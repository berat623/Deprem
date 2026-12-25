"""Canlı çözüm motoru: dalga verisi → P/S pikleri → deprem → konum, büyüklük, şiddet, fay düzlemi.

`add` her iş parçacığından çağrılabilir. `step` tek iş parçacığında art arda çalışır; bütün hesap oradadır.
Zamanlar epoch saniyesidir. Saat dışarıdan verilir, böylece geçmiş kayıtlar canlıymış gibi oynatılabilir.
"""
import collections
import functools
import gzip
import json
import logging
import math
import time
from dataclasses import dataclass, field
from types import SimpleNamespace

import numpy as np
from scipy.signal import butter, sosfilt

from . import config, geo, intensity, magnitude, mechanism, moment, places, stations, ttimes
from .associate import FAR, QMIN, SNR3, Associator, Pick
from .learn import Learner
from .picker import Picker, peaks
from .ttimes import SG, P, lookup
from .waves import Waves

log = logging.getLogger(__name__)
SPAN, STEP = 30.01, 20.0        # seçici penceresi ve uzun veride adım (s)
BATCH = 360                     # bir adımda en çok pencere: arşiv yığını canlı akışı bekletmesin
POOL = 1800                     # s; pikler bu kadar saklanır
ACTIVE = 1500                   # s; deprem bu kadar güncellenir, sonra kesinleşir
YOUNG = 180                     # s; bu yaştan sonra deprem yeni piklerle daha seyrek baştan ilişkilendirilir
AHEAD = 60                      # s; bilgisayarın saati de biraz yanlış olabilir
CLIP = 7.4e6                    # 24 bit sayısallaştırıcıda kırpılma sınırı (sayım)
MT_MIN = 3.4                    # moment tensörü denenecek en küçük büyüklük
BAND = butter(2, [2, 12], "band", fs=100, output="sos")
table = functools.cache(ttimes.build_table)


@dataclass(eq=False)
class Event:
    id: str                                             # ilk yayında verilir
    sol: object
    members: list
    q: float
    born: float                                         # ilk yayın anı
    sta: dict = field(default_factory=dict)             # istasyon ölçümleri
    ml: tuple = None                                    # (değer, saçılım, sayı)
    early: bool = True                                  # büyüklük yalnız P dalgasından
    fm: object = None
    mt: object = None
    mt_at: float = 0.0                                  # son moment denemesinin veri yaşı ve istasyon sayısı
    mt_n: int = 0
    asked: set = field(default_factory=set)             # arşivden istenen istasyonlar
    history: list = field(default_factory=list)
    first: dict = None
    weak: float = None                                  # inandırıcılığını yitirdiği an
    dirty: bool = True                                  # konum değişti
    checked: float = 0.0
    thought: float = 0.0                                # son baştan ilişkilendirme denemesi
    stirred: bool = False                               # o denemeden sonra çevresinde kendisine ait olmayan pik çıktı mı
    shown: tuple = None
    floor: int = 0                                      # yeniden başlatmada: kayıtlı çözümün pik sayısı, altına inen çözüm yayımlanmaz
    drawn: float = 0.0                                  # dalga çiziminin son kaydı

    @property
    def mag(self):
        """(değer, tür, belirsizlik, istasyon sayısı)"""
        if self.mt and (self.mt.quality < "C" or not self.ml or self.ml[0] >= 4.5):              # küçük depremde kaba Mw gürültüyle şişer
            return self.mt.mw, "Mw", 0.1, len(self.mt.used)
        return (self.ml[0], "MLp" if self.early else "ML", self.ml[1], self.ml[2]) if self.ml else (None, "", None, 0)


class Engine:
    def __init__(self, inv, clock=time.time, notify=lambda kind, data: None, known=lambda t0, lat, lon, named: None):
        self.inv, self.clock, self.notify, self.known = inv, clock, notify, known
        self.waves, self.picker, self.tab = Waves(inv), Picker(), table()
        self.learned = Learner(self.tab, stations.delays())
        self.assoc = Associator(inv, self.tab, self.learned)
        self.queue, self.todo = collections.deque(), set()
        self.first, self.done = {}, {}                  # istasyon → ilk veri anı, seçicinin işlediği son an
        self.blind = set()                              # düşey sensörü ölü istasyonlar: yataylarından okunur
        self.heard = set()                              # (istasyon, 10 s'lik dilim): kaydın sağlam olduğu görüldü
        self.picks = collections.defaultdict(list)
        self.events, self.polar, self.swept = [], {}, 0.0
        self.far = Event("", None, [], 0.0, 0.0)        # uzak depremlerin dalgasına ait piklerin sahibi
        self.named = set()                              # bu çalıştırmada verilen kimlikler
        self.doubts, self.asked = [], {}                # şüpheliler: (oluş zamanı, enlem, boylam, sorulacak istasyonlar, kalite); arşiv → son soru anı

    def add(self, packet):
        self.queue.append(packet)

    def step(self):
        now = self.clock()
        while self.queue:
            p = self.queue.popleft()
            if p.t0 + len(p.data) / p.sps > now + AHEAD:        # saati ileri giden istasyon
                continue
            if got := self.waves.add(p):
                key, start = got
                self.first.setdefault(key, p.t0)
                self.todo.add(key)
                if start < self.done.get(key, 0) - 10:          # geç gelen yatay bileşen ya da dolan kopma: o aralık yeniden taranır
                    self.done[key] = start
        fresh = self._pick()
        if fresh:
            self._attach()
            self._rethink(fresh, now)
            self._associate(fresh, now)
        for ev in list(self.events):
            try:
                self._review(ev, now)
            except Exception:                                   # bir depremdeki hesap hatası ötekileri bekletmesin
                log.exception("%s işlenemedi", ev.id)
        if now - self.swept > 60:
            self.swept = now
            self.doubts = [d for d in self.doubts if d[0] > now - POOL]             # daha erken unutulursa aynı piklerden yeniden doğar
            self.heard = {h for h in self.heard if h[1] > (now - POOL) / 10}
            for k, ps in self.picks.items():
                self.picks[k] = [p for p in ps if p.t > now - POOL]

    # ---- pikleme -------------------------------------------------------------------------------------------------

    def _pick(self):
        """Yeni veriye seçiciyi uygular; yeni ya da iyileşen pikleri döndürür."""
        jobs = []
        for key in sorted(self.todo, key=lambda k: "live" not in self.inv[k]):
            kind = "vel" if "vel" in self.inv[key] else "acc"
            end = self.waves.ends(key, kind)[0]
            a = max(self.done.get(key, 0.0), self.first[key], end - self.waves.seconds + 60)
            if end - a < 0.5:
                self.todo.discard(key)
                continue
            if len(jobs) >= BATCH:
                break
            starts = [end - SPAN] if end - a <= STEP else [*np.arange(a - 10, end - SPAN, STEP), end - SPAN]
            (self.blind.add if self.waves.dead(key) else self.blind.discard)(key)
            for s in starts:
                x, ok = self.waves.window(key, s, s + SPAN, kind)
                if key in self.blind:
                    x[0], ok[0] = x[1], ok[1]
                if ok[0]:
                    if kind == "acc":
                        x = np.cumsum(x - x.mean(-1, keepdims=True), -1) * 0.01
                    jobs.append((key, s, ok[1] or ok[2], x))
            self.done[key] = end
            self.todo.discard(key)
        fresh = []
        for i in range(0, len(jobs), 128):
            part = jobs[i:i + 128]
            for (key, s, horizontal, x), p, q in zip(part, *self.picker.probs(np.array([j[3] for j in part]))):
                for ph, y in ((0, p), (1, q if horizontal else None)):
                    fresh += [m for t, prob in (peaks(y) if y is not None else ())
                              if t > 1 and self._continuous(key, s + t) and (m := self._merge(key, ph, s + t, prob, self._snr(x[0], t) if ph == 0 else 0.0))]
        return fresh

    @staticmethod
    def _snr(z, t):
        """P'nin ilk 3 saniyesinin, öncesindeki gürültüye oranı."""
        i, y = int(t * 100), np.abs(sosfilt(BAND, z - z[0]))
        return float(y[max(0, i - 10):i + 300].max() / (np.sqrt(np.square(y[min(100, i // 3):max(i - 60, 60)][-640:]).mean()) + 1e-30))

    def _continuous(self, key, t):
        """Veri başlangıcı ve kopma sonrası basamak bütün istasyonlarda aynı anda sahte varış üretir: öncesi dolu olmalı."""
        r = self.waves.rings[(key, "vel" if "vel" in self.inv[key] else "acc", 0)]
        return bool(np.isfinite(r.get(t - 4, t - 0.1)).all())

    def _merge(self, key, ph, t, prob, snr):
        """Aynı varışın pencereden pencereye tekrarını birleştirir, en güvenilir okumayı tutar."""
        for p in self.picks[key]:
            if p.ph == ph and abs(p.t - t) < (1.0 if ph == 0 else 1.5):
                risen, p.snr = p.snr < SNR3 <= snr, max(p.snr, snr)             # veri geldikçe sinyal belirginleşir
                if prob > p.prob + 0.02:
                    if p.ev and abs(p.t - t) > 0.05:
                        p.ev.dirty = True
                    p.t, p.prob = t, prob
                    return p
                return p if risen else None
        p = Pick(key, ph, t, prob, snr)
        self.picks[key].append(p)
        return p

    def alive(self, key, t):
        """İstasyon t anında gerçekten kayıt yapıyor ve o an seçiciden geçmiş miydi?"""
        if self.done.get(key, 0) < t + 3:
            return False
        if (slot := (key, int(t // 10))) in self.heard:
            return True
        r = self.waves.rings.get((key, "vel", int(key in self.blind)))
        d = r.get(t - 2, t + 3) if r else np.empty(0)
        if not len(d) or np.isfinite(d).mean() <= 0.8 or np.nanmax(d) == np.nanmin(d):
            return False
        self.heard.add(slot)
        return True

    # ---- ilişkilendirme ------------------------------------------------------------------------------------------

    def _attach(self):
        """Yeni pikleri bilinen depremlere bağlar, gerekiyorsa yeniden konumlar."""
        for ev in sorted(self.events, key=lambda e: -e.q):
            s = ev.sol
            for _ in range(2):
                pool = [p for ps in self.picks.values() for p in ps if p.ev in (None, ev) and s.t0 - 4 < p.t < s.t0 + 260]
                m = self.assoc.witnesses(s, self.assoc.match(s, pool), self.alive)
                if len({p.key for p in m}) < 3 or (set(map(id, m)) == set(map(id, ev.members)) and not ev.dirty):
                    break
                s = self.assoc.solve(m, (s.lat, s.lon))
                self._assign(ev, s, m)

    def _assign(self, ev, sol, members):
        for p in ev.members:
            p.ev = None
        for p in members:
            p.ev = ev
        ev.sol, ev.members, ev.dirty, ev.checked = sol, members, True, 0.0

    def _rethink(self, fresh, now):
        """Depremi çevresindeki bütün piklerle baştan ilişkilendirir (gençken sık, sonra seyrek): az istasyonlu ilk çözüm yanlış yere oturmuş ya da deprem ikiye bölünmüş olabilir."""
        for ev in sorted(self.events, key=lambda e: e.born):
            s = ev.sol
            ev.stirred |= any(p.ev is not ev and s.t0 - 10 < p.t < s.t0 + 200 for p in fresh)
            if ev not in self.events or not ev.stirred or now - ev.thought < (2 if now - ev.born < YOUNG else 15):
                continue
            ev.thought, ev.stirred = now, False
            rivals = [e for e in self.events if e is not ev and abs(e.sol.t0 - s.t0) < 40 and now - e.born < YOUNG and geo.dist_az(e.sol.lat, e.sol.lon, s.lat, s.lon)[0] < 350]
            free = (None, ev, *rivals)
            best = self.assoc.run([p for ps in self.picks.values() for p in ps if p.ev in free and s.t0 - 30 < p.t < s.t0 + 200], self.alive, limit=1, fresh=ev.members)
            if not best or best[0][2] < 1.05 * max(self.assoc.quality(e.sol, e.members, self.alive) for e in (ev, *rivals)) + 0.1:
                continue
            sol, members, _ = best[0]
            seen, had = ({p.key for p in m} for m in (members, ev.members))
            both, had_both = ({p.key for p in m if p.ph} & {p.key for p in m if not p.ph} for m in (members, ev.members))
            kept, sure = sum(p.ev is ev for p in members), len(both) >= max(2, len(had_both) + 1)    # S−P farkı, yalnız P'den güçlü kanıttır
            if kept < (3 if sure else len(ev.members) / 2) or not sure and len(seen) < len(had):    # başka bir deprem ya da daha az tanık
                continue
            self._assign(ev, sol, members)
            for e in rivals:
                rest = [p for p in e.members if p.ev is e]
                if len(rest) == len(e.members):
                    continue
                e.members = rest
                if len({p.key for p in rest}) >= 3:
                    self._assign(e, self.assoc.solve(rest, (e.sol.lat, e.sol.lon)), rest)
                    if self.assoc.check(e.sol, rest, self.alive):
                        continue
                self._withdraw(e)

    def _busy(self, p):
        """Pik, bilinen bir depremin o istasyondaki dalga katarında (P'den Lg sonuna; çok uzakta yalnız P'de) mı? Bunlar yeni deprem kurmamalı."""
        i = self.assoc.idx[p.key]
        for ev in self.events:
            s, dt = ev.sol, p.t - ev.sol.t0
            if -5 < dt < 260:
                d = geo.dist_az(s.lat, s.lon, self.assoc.slat[i], self.assoc.slon[i])[0]
                mag, first = ev.mag[0] or 3.5, lookup(self.tab, d, s.depth, P)
                if d < 150 * (mag - 1) and first - 5 < dt < max(lookup(self.tab, d, s.depth, SG) + 5, d / 2.9 + 8) or d < min(ttimes.XMAX, 10 ** (0.42 * mag + 1.3)) and abs(dt - first) < 3 + 0.004 * d:
                    return True
        return False

    def _set_apart(self, picks, slow):
        """Ağdan geçen düz dalgayı kaynağına bırakır: bilinen bir depremse ona, değilse uzak bir depreme. Dalgadan kurulmuş küçük sahte depremler geri çekilir."""
        for _ in range(3):
            wave = self.assoc.distant(picks, slow)
            if not wave:
                return
            ids = set(map(id, wave))
            source = next((ev for ev in self.events if self.assoc.explains(ev.sol, wave)), None)
            for ev in list(self.events):
                first = [id(p) in ids for p in ev.members if p.ph == 0]
                both = {p.key for p in ev.members if p.ph} & {p.key for p in ev.members if not p.ph}
                if ev is not source and len(both) < 2 and 0.6 * len(first) < sum(first) < len(wave) / 2:       # iki istasyonda S−P farkı tutan yerel depremdir; dalganın çoğunu taşıyan, gerçek bir büyük depremin ilk hâli olabilir
                    self._withdraw(ev)
            for p in wave:
                if p.ev in (None, self.far):
                    p.ev = None if source and self.assoc.residual(source.sol, p)[1] < FAR[0] else self.far
            picks = [p for p in picks if id(p) not in ids]

    def _associate(self, fresh, now):
        """Sahipsiz piklerden yeni deprem arar; yalnız yeni pik düşen zaman dilimlerinde."""
        tried = set()
        for w in sorted({int(p.t // 120) for p in fresh if p.ev is None}):
            a, b, skip = w * 120 - 130, w * 120 + 250, set()
            around = [p for ps in self.picks.values() for p in ps if a < p.t < b]
            self._set_apart(around, 1 / 9.3)
            for _ in range(8):
                pool = [p for ps in self.picks.values() for p in ps if p.ev is None and a < p.t < b and id(p) not in skip and not self._busy(p)]
                found = self.assoc.run(pool, self.alive, limit=1, fresh=fresh, tried=tried)
                if not found:
                    break
                sol, members, q = found[0]
                apart = 50 if len({p.key for p in members if p.ph} & {p.key for p in members if not p.ph}) >= 3 else 120       # üç S−P farkı yeri kesinleştirir: aynı anda olan başka bir deprem
                near = [e for e in self.events if abs(e.sol.t0 - sol.t0) < 15 + e.sol.rms and geo.dist_az(e.sol.lat, e.sol.lon, sol.lat, sol.lon)[0] < apart]
                if near:                                                        # aynı deprem ikiye bölünmüş: baştan ilişkilendir
                    ev = max(near, key=lambda e: e.q)
                    best = self.assoc.run(ev.members + members, self.alive, limit=1)
                    if best and best[0][2] > ev.q:
                        self._assign(ev, *best[0][:2])
                    skip.update(map(id, members))
                    continue
                ev = Event("", sol, members, q, now)
                self._assign(ev, sol, members)
                self.events.append(ev)
            self._set_apart(around, 1 / 7.6)                                    # Pn hızında geçen, kaynağı bölgede bulunamayan dalga (İran, İtalya…)
        for s, m, q in self.assoc.doubts:
            self._suspect(s, m, q)
        self.assoc.doubts.clear()
        for p in fresh:                                                         # seyrek ağda küçük deprem yalnız iki komşu istasyonda açık görülür: ilk varılanın çevresine bakılır
            if p.ev is None and not p.ph and p.prob >= 0.8 and p.snr >= 10 and not self._busy(p):
                pair = next((o for ps in self.picks.values() for o in ps if o.ev is None and not o.ph and o.prob >= 0.5 and o.snr >= 6 and self._neighbours(p, o)), None)
                if pair:
                    one = min(p, pair, key=lambda x: x.t)
                    self._suspect(SimpleNamespace(t0=one.t - 2, lat=self.inv[one.key]["lat"], lon=self.inv[one.key]["lon"]), [p, pair], 0.5)

    def _neighbours(self, p, o):
        """İki P komşu istasyonlarda ve aynı depremden olabilecek kadar yakın zamanlı mı? Aynı yerdeki iki istasyon aynı gürültüyü duyar: sayılmaz."""
        if abs(o.t - p.t) > 20:
            return False
        (a, b), (c, d) = ((self.inv[x.key]["lat"], self.inv[x.key]["lon"]) for x in (p, o))
        d = geo.dist_az(a, b, c, d)[0]
        return 3 < d < 100 and abs(o.t - p.t) < d / 5 + 0.5

    def _suspect(self, s, members, q):
        """Kanıtı yetmeyen aday: arşiv yalnız düşey tarandığı için S görünmez. Üyelerin ve en yakın istasyonların yatayları istenir."""
        same = lambda t, la, lo, *_: abs(t - s.t0) < 20 and geo.dist_az(la, lo, s.lat, s.lon)[0] < 120
        if any(same(e.sol.t0, e.sol.lat, e.sol.lon) for e in self.events) or any(same(*d) and d[4] > q - 0.1 for d in self.doubts):
            return
        left = {k for d in self.doubts if same(*d) for k in d[3]}               # öncekinin henüz sorulmamış istasyonları
        self.doubts = [d for d in self.doubts if not same(*d)]
        dist = self._dist(s)
        near = [self.assoc.keys[i] for i in np.argsort(dist) if dist[i] < 100 and self.assoc.sensitive[i]][:6]
        self.doubts.append((s.t0, s.lat, s.lon, {k for k in [*near, *(p.key for p in members), *left] if "live" not in self.inv[k]}, q))
        log.info("şüpheli: %s, %.2f K %.2f D, %d istasyon, kalite %.1f", time.strftime("%H:%M:%S", time.gmtime(s.t0)), s.lat, s.lon, len({p.key for p in members}), q)

    # ---- depremin yaşam döngüsü ----------------------------------------------------------------------------------

    def _review(self, ev, now):
        age = now - ev.born
        if now - ev.checked >= (1 if age < 120 else 5 if age < 600 else 15):
            ev.checked = now
            ev.q = self.assoc.quality(ev.sol, ev.members, self.alive)
            sound = ev.q >= QMIN if len(ev.members) >= 12 else self.assoc.check(ev.sol, ev.members, self.alive) > 0
            sound = sound and self._felt(ev)
            ev.weak = None if sound else ev.weak or now
            if ev.weak and now - ev.weak > 40:
                return self._withdraw(ev)
            if self._measure(ev) or ev.dirty or age < 120:
                self._first_motion(ev)
            self._moment(ev)
            ev.dirty = False
            self._publish(ev, now)
        if now - ev.sol.t0 > ACTIVE and age > 300:
            self._drop(ev)
            if ev.shown:
                e = self.view(ev, "kesin")
                self.learned.add(e)
                self.notify("final", e)

    def _felt(self, ev):
        """Yatay kaydı da gelmiş, S penceresi tamamlanan yakın istasyonların en az üçte biri gürültü üstünde sinyal görmüş olmalı.
        Okumaların üçte biri de bu büyüklüğün görülebileceği uzaklıkta olmalı: veri yeni başlarken yakın istasyonların sustuğu bilinmez.
        Çok tanıklı depremde ve büyük bir depremden sonraki on dakikada aranmaz: orada "gürültü" öncekinin kuyruğudur."""
        close = np.asarray(ev.sol.dist) < 1.5 * magnitude.reach(ev.mag[0] if ev.mag[0] is not None else 9)
        clear = {p.key for p in ev.members if p.ph and p.prob > 0.5}                                # S'si açıkça okunan istasyon da görmüştür
        done = [r["ml"] is not None or k in clear for k, r in ((k, ev.sta.get(k)) for k in {p.key for p in ev.members}) if r and r["stage"] == "S" and r["final"] and r["n"] > 1 and r["d"] < 250]
        coda = any(0 < ev.sol.t0 - e.sol.t0 < 600 and (e.mag[0] or 0) >= 4 for e in self.events)
        return coda or ev.q >= 3 * QMIN or close.sum() >= len(close) / 3 and (len(done) < 3 or sum(done) >= max(2, len(done) / 3))

    def _drop(self, ev):
        """Olayı listeden çıkarır. Pikleri olayda kalır: aynı piklerden yeniden deprem kurulmaz."""
        self.events.remove(ev)

    def _withdraw(self, ev):
        """Yayından çeker. Okumaları serbest kalır: yeni bir okumayla birlikte yine inandırıcı olurlarsa deprem geri gelir."""
        self._drop(ev)
        for p in ev.members:
            if p.ev is ev:
                p.ev = None
        if ev.shown:
            log.info("geri çekildi: %s", ev.id)
            self.notify("cancel", {"id": ev.id})

    def _dist(self, sol):
        return np.array([geo.dist_az(sol.lat, sol.lon, a, b)[0] for a, b in zip(self.assoc.slat, self.assoc.slon)])

    def _measure(self, ev):
        """Her istasyonda büyüklük, en büyük yer hareketi ve S/P oranı; S gelmeden P'den erken tahmin.
        → bir istasyonun ölçümü tamamlandıysa True."""
        s, first, m, fresh = ev.sol, not ev.ml, ev.ml[0] if ev.ml else 3.5, False
        hp, picked = magnitude.corner(m), {(p.key, p.ph): p.t for p in ev.members}
        dist = self._dist(s)
        for i in np.argsort(dist):
            d, key = float(dist[i]), self.assoc.keys[i]
            if d > magnitude.reach(m):
                break
            if self.inv[key].get("timing"):                     # genliğine güvenilmeyen istasyon
                continue
            old, kind = ev.sta.get(key), "vel" if "vel" in self.inv[key] else "acc"
            ends = self.waves.ends(key, kind)
            if old and old["final"] and abs(old["d"] - d) < 3 + 0.05 * d and old["hp"] == hp and sum(e >= old["stop"] for e in ends) <= old["n"]:
                continue                                        # arşivde yataylar düşeyden sonra gelebilir: o zaman yeniden ölçülür
            tp = picked.get((key, 0), s.t0 + lookup(self.tab, d, s.depth, P))
            ts = picked.get((key, 1), s.t0 + lookup(self.tab, d, s.depth, SG))
            stop = ts + 8 + 0.1 * d
            end = min((e for e in ends[1:] if e > tp - 10), default=ends[0])
            secs = min(ends[0], ts - 0.5) - tp
            if end < ts + 3 and (secs < 2 or (key, 0) not in picked):
                continue
            rec = dict(d=d, final=end >= stop, hp=hp, stage="S", ml=None, stop=stop, n=sum(e >= stop for e in ends), town=not self.assoc.sensitive[i])
            if self.waves.peak(key, tp, max(min(end, stop), tp + 2), kind) > CLIP and not key.startswith("IU."):
                if kind == "vel" and "acc" in self.inv[key] and min(self.waves.ends(key, "acc")) >= ts + 3:
                    kind, end = "acc", min(self.waves.ends(key, "acc"))
                    rec["final"] = end >= stop
                else:
                    ev.sta[key] = rec | dict(stage="clip")
                    continue
            until, ip, r = min(end, stop), 2000, math.hypot(d, s.depth)
            x, ok = self.waves.window(key, tp - 20, max(until, tp + 2.5), kind)
            if not ok[0]:
                continue
            if end < ts + 3:
                rec["stage"], rec["ml"] = "P", magnitude.p_ml(x[0], kind, ip, secs, hp, r)
            else:
                a, b = max(ip, int((ts - tp + 19) * 100)), int((until - tp + 20) * 100)
                amp, snr = magnitude.wa_amplitude(x, kind, ip, a, b, hp, ok)
                if snr > magnitude.SNR:
                    rec["ml"] = magnitude.ml(amp, r)
                    if ok[1] and ok[2]:
                        self._motion(rec, x, kind, ip, a, b)
                else:
                    rec["cap"] = magnitude.ml(amp, r)           # S seçilmiyor: deprem en çok bu büyüklükte olabilir
            ev.sta[key] = rec
            fresh |= rec["final"]
        rows = list(ev.sta.values())
        for r in rows:
            r["stray"] = r["stage"] == "S" and r["ml"] is not None and magnitude.stray(r, rows)
        sw, pw = magnitude.chosen(rows), [(r["d"], r["ml"]) for r in rows if r["stage"] == "P" and r["ml"] is not None and not r["stray"]]
        caps = [(r["d"], r["cap"]) for r in rows if "cap" in r]
        if not sw and len(caps) >= (3 if pw else 2):
            ev.early, ev.ml = False, magnitude.ceiling(caps)
        elif sw or pw:
            ev.early = len(sw) < 3 and len(pw) > len(sw)
            ev.ml = magnitude.network(pw if ev.early else sw)
        if first and ev.ml and magnitude.corner(ev.ml[0]) != hp:
            return self._measure(ev) or fresh                   # büyüklük bilinmeden seçilen süzgeç yanlış çıktı: yayından önce doğrusuyla ölç
        return fresh

    def _motion(self, rec, x, kind, ip, a, b):
        """En büyük yatay ivme (cm/s²) ve hız (cm/s), aletsel şiddet, S/P genlik oranı (log10)."""
        y = magnitude.highpass(x, 0.1)
        v, acc = (y, np.diff(y, axis=1) * 100) if kind == "vel" else (np.cumsum(y, 1) * 0.01, y)
        h = slice(max(ip, a - 300), b)
        rec["pga"], rec["pgv"] = float(np.abs(acc[1:, h]).max() * 100), float(np.abs(v[1:, h]).max() * 100)
        rec["mmi"] = intensity.from_motion(rec["pga"], rec["pgv"])
        if kind == "vel" and a - ip > 150:
            z = magnitude.highpass(x, 1.0)
            pa, sa = np.abs(z[0, ip - 20:ip + min(200, a - ip - 50)]).max(), np.hypot(z[1], z[2])[a:a + 500].max()
            if pa > 4 * np.abs(z[0, 500:ip - 50]).max():
                rec["sp"] = math.log10(sa / pa)

    def _first_motion(self, ev):
        rows, near = [], 0
        for p, d, az, toff in zip(ev.members, ev.sol.dist, ev.sol.az, ev.sol.toff):
            if p.ph == 0 and d < 400 and "vel" in self.inv[p.key]:
                k = (p.key, round(p.t, 2))
                if k not in self.polar:
                    if self.waves.ends(p.key)[0] < p.t + 1:
                        continue
                    self.polar[k] = mechanism.polarity(self.waves.window(p.key, p.t - 4, p.t + 1)[0][0], 400)
                sta = ev.sta.setdefault(p.key, dict(d=float(d), final=False, hp=0, stage="", ml=None))
                sta["pol"], w = self.polar[k]
                rows.append((az, toff, sta["pol"], w, sta.get("sp", math.nan) if d < 150 else math.nan))
                near += d < 150 and sta["pol"] != 0
        # Uzak istasyonların Pn ışınları benzer açıyla çıkar, tek başına fay düzlemini bağlamaz
        ev.fm = mechanism.first_motion(*map(np.array, zip(*rows))) if len(rows) >= mechanism.MIN_POL and near >= mechanism.MIN_POL / 2 else None
        if len(self.polar) > 20000:
            self.polar.clear()

    def _moment(self, ev):
        """Yeterli uzun periyot verisi birikince moment tensörü; yeni istasyon ya da bileşen geldikçe yinelenir."""
        s, mag = ev.sol, ev.ml[0] if ev.ml else 0
        if mag < MT_MIN:
            return
        reach = next(b[4] for b in moment.BANDS if mag < b[0])
        recs, dist = [], self._dist(s)
        ready = [(float(dist[i]), k, sum(x - s.t0 > dist[i] / 2.6 + 15 for x in e)) for i, k in enumerate(self.assoc.keys) if dist[i] < reach and not self.inv[k].get("timing") and k not in self.blind and self.inv[k].get("vel", {}).get("T0", 0) >= 10
                 and (e := self.waves.ends(k)) and e[0] - s.t0 > dist[i] / 2.6 + 15 and self.waves.rings[(k, "vel", 0)].i1]
        age, size = max((self.waves.ends(k)[0] for _, k, _ in ready), default=s.t0) - s.t0, sum(n for *_, n in ready)
        if len(ready) < 3 or not (size >= ev.mt_n * 1.25 + 1 or age > ev.mt_at * 1.4) or (ev.mt_n and ev.mt_at > 330 and size < ev.mt_n + 5):
            return
        ev.mt_at, ev.mt_n = age, size
        for d, k, _ in ready:
            stop = min([e for e in self.waves.ends(k) if e - s.t0 > d / 2.6 + 15] + [s.t0 + 540])       # yataylar önceki depremden kalmış olabilir
            if self.waves.peak(k, s.t0, stop) > CLIP and not k.startswith("IU."):
                continue
            x, ok = self.waves.window(k, s.t0 - moment.PRE, stop, sps=1)
            if ok[0]:
                az, back = geo.dist_az(s.lat, s.lon, self.inv[k]["lat"], self.inv[k]["lon"])[1], geo.dist_az(self.inv[k]["lat"], self.inv[k]["lon"], s.lat, s.lon)[1]
                a, h = math.radians(back + 180), bool(ok[1] and ok[2])
                x = np.array([x[0], x[1] * math.cos(a) + x[2] * math.sin(a), x[2] * math.cos(a) - x[1] * math.sin(a)], float)
                recs.append(moment.Record(k, d, float(az), x, (True, h, h), self.inv[k]["vel"]["T0"], stop - s.t0))
        mt = moment.invert(recs, s.depth, mag)
        if mt is None or mt.quality == "D" or mt.mw - mag > 0.8 and mag < 5:      # küçük depremde uzun periyot gürültüsü Mw'yi şişirir
            return
        if ev.mt is None or mt.quality <= ev.mt.quality or len(mt.used) >= 1.5 * len(ev.mt.used):
            ev.mt = mt
            log.info("%s moment tensörü: Mw %.1f, %s, uyum %%%.0f, %d istasyon", ev.id, mt.mw, mt.quality, mt.vr, len(mt.used))

    # ---- arşiv istekleri -----------------------------------------------------------------------------------------

    def nearby(self, src, end):
        """Sırayı beklemeden taranacak arşiv istasyonları, yakından uzağa: yeni bir depremin ya da sahipsiz, belirgin bir P'nin çevresinde olup
        dalganın varmış olması gerektiği hâlde kaydı alınmamış olanlar. end: arşivin güncel ucu."""
        out = {}

        def seek(s, most, reach, arrival):
            dist = self._dist(s)
            for i in np.argsort(dist):
                k, d = self.assoc.keys[i], float(dist[i])
                if d > reach or not most or arrival(d) > end:
                    break
                if self.inv[k]["src"] != src or "live" in self.inv[k] or not self.assoc.sensitive[i] or d < 1:
                    continue
                most -= 1
                if self.waves.ends(k)[k in self.blind] < arrival(d):
                    out[k] = min(d, out.get(k, d))
        for s in (ev.sol for ev in self.events):
            if end - s.t0 < 200:
                seek(s, 8, 150, lambda d, s=s: s.t0 + lookup(self.tab, d, s.depth, P) + 5)
        for p in [p for ps in self.picks.values() for p in ps if p.ev is None and not p.ph and p.prob >= 0.5 and p.snr >= SNR3 and end - p.t < 120 and not self._busy(p)]:
            seek(SimpleNamespace(**{c: self.inv[p.key][c] for c in ("lat", "lon")}), 6, 120, lambda d, p=p: p.t + d / 5.5 + 4)
        return sorted(out, key=out.get)

    def wanted(self, src, now, n=4):
        """Etkin depremler, sonra şüpheliler için arşivden istenecek istasyonlar: (anahtarlar, başlangıç, bitiş) ya da None."""
        lag = config.ARCHIVES[src]["lag"]
        for ev in sorted(self.events, key=lambda e: -(e.mag[0] or 0)):
            mag, s = ev.mag[0] or 3.0, ev.sol
            radius, most = next(v for m, *v in ((3, 120, 12), (4, 200, 20), (5, 300, 32), (11, 500, 48)) if mag < m)
            dist = self._dist(s)
            first = [p.key for p in sorted(ev.members, key=lambda p: p.t) if p.ph == 0][:n]         # konum yanlışsa bunların S'si düzeltir
            near = [self.assoc.keys[i] for i in np.argsort(dist) if dist[i] < radius]
            keys = [k for k in dict.fromkeys(first + near) if self.inv[k]["src"] == src and "live" not in self.inv[k]][:most]
            keys = [k for k in keys if k not in ev.asked][:n]
            if not keys:
                continue
            far = max(float(dist[self.assoc.idx[k]]) for k in keys)
            if now > s.t0 + (far / 2.3 + 45 if mag >= MT_MIN else lookup(self.tab, far, s.depth, SG) + 12 + 0.1 * far) + lag:        # küçükte `_measure`ın S penceresi yeter
                ev.asked.update(keys)
                return keys, s.t0 - moment.PRE, now - lag
        if now - self.asked.get(src, 0) > 20:                                    # şüpheliler taramayı aç bırakmasın
            for t0, _, _, keys, _ in sorted(self.doubts, key=lambda d: -d[4]):
                ask = sorted(k for k in keys if self.inv[k]["src"] == src)
                if ask and now > t0 + 40 + lag:
                    keys.difference_update(ask)
                    self.asked[src] = now
                    return ask, t0 - 15, min(now - lag, t0 + 60)
        return None

    # ---- yayın ---------------------------------------------------------------------------------------------------

    def _name(self, ev):
        """Depreme kimlik verir; motor yeniden başlayınca kayıtlı deprem eski kimliğiyle sürer.
        İlk konum yanlışsa kayıtlı deprem ancak konum düzelince tanınır: o zaman yeni kayıt silinir."""
        if ev.floor:                                    # kayıtlı bir depremi sürdürüyor
            return
        s = ev.sol
        old = self.known(s.t0, s.lat, s.lon, self.named if ev.id else {e.id for e in self.events})
        if ev.id and not old:
            return
        if ev.shown:
            self.notify("cancel", {"id": ev.id})
            ev.shown, ev.drawn = None, 0.0
        ev.id, ev.floor = old or (time.strftime("%Y%m%d%H%M%S", time.gmtime(s.t0)), 0)
        while any(e is not ev and e.id == ev.id for e in self.events):
            ev.id += "b"
        self.named.add(ev.id)

    def _publish(self, ev, now):
        s, (mag, kind, _, _) = ev.sol, ev.mag
        a, b, c, d = config.REGION
        if mag is None or not (a <= s.lat <= b and c <= s.lon <= d) or not ev.shown and not self._felt(ev):
            return
        self._name(ev)
        if len(ev.members) < ev.floor:
            return
        if now - ev.drawn > (12 if now - ev.born < 180 else 90):
            ev.drawn = now
            self.notify("waves", (ev.id, gzip.compress(json.dumps(self.snapshot(ev), separators=(",", ":")).encode(), 5)))
        best = ev.mt or ev.fm
        shown = (round(s.lat, 2), round(s.lon, 2), round(s.depth), round(mag, 1), kind, len(ev.members), sum((r["ml"] is not None) + ("pga" in r) for r in ev.sta.values()),
                 best and tuple(round(x) for x in best.plane1))
        if shown == ev.shown:
            return
        ev.shown = shown
        if not ev.first:
            ev.first = dict(delay=round(now - s.t0, 1), lat=round(s.lat, 3), lon=round(s.lon, 3), mag=round(mag, 1), nsta=len({p.key for p in ev.members}))
            log.info("yeni deprem %s: %.1f, %.2f K %.2f D, %.0f s sonra", ev.id, mag, s.lat, s.lon, now - s.t0)
        h = ev.history
        if not h or geo.dist_az(h[-1]["lat"], h[-1]["lon"], s.lat, s.lon)[0] > 1 or abs(h[-1]["mag"] - mag) >= 0.1 or h[-1]["type"] != kind:
            h.append(dict(t=round(now, 1), lat=round(s.lat, 3), lon=round(s.lon, 3), z=round(s.depth, 1), mag=round(mag, 2), type=kind, n=len(ev.members)))
        self.notify("event", self.view(ev))

    def grade(self, ev):
        s, n = ev.sol, len({p.key for p in ev.members})
        return "ABCD"[max(0 if s.gap <= 135 else 1 if s.gap <= 200 else 2 if s.gap <= 270 else 3, 0 if n >= 10 else 1 if n >= 7 else 2,
                          0 if s.smaj <= 4 else 1 if s.smaj <= 9 else 2 if s.smaj <= 20 else 3, 0 if s.rms <= .7 else 1 if s.rms <= 1.1 else 2)]

    def view(self, ev, status=None):
        """Depremin JSON'a yazılabilir tam görünümü."""
        s, (mag, kind, err, nmag) = ev.sol, ev.mag
        rows = {}
        for p, d, az, res in zip(ev.members, s.dist, s.az, s.res):
            r = rows.setdefault(p.key, dict(key=p.key, d=round(float(d), 1), az=round(float(az))))
            r["ps"[p.ph]], r["ps"[p.ph] + "res"], r["ps"[p.ph] + "prob"] = round(p.t, 2), round(float(res), 2), round(p.prob, 2)
        for k, m in ev.sta.items():
            if not m.get("stray") and (k in rows or m["ml"] is not None):
                r = rows.setdefault(k, dict(key=k, d=round(m["d"], 1)))
                r |= {c: round(m[c], 3) for c in ("ml", "pga", "pgv", "mmi", "pol") if m.get(c) is not None}
        for r in rows.values():
            r["lat"], r["lon"] = self.inv[r["key"]]["lat"], self.inv[r["key"]]["lon"]
        out = dict(id=ev.id, t0=round(s.t0, 2), lat=round(s.lat, 4), lon=round(s.lon, 4), depth=round(s.depth, 1), fixed=s.fixed, zerr=round(s.zerr, 1),
                   smaj=round(s.smaj, 1), smin=round(s.smin, 1), saz=round(s.saz), gap=round(s.gap), dmin=round(s.dmin, 1), rms=round(s.rms, 2),
                   nsta=len({p.key for p in ev.members}), npick=len(ev.members), mag=round(mag, 1), magtype=kind, magerr=round(err, 2), nmag=nmag,
                   grade=self.grade(ev), status=status or ("ilk" if ev.early else "otomatik"), born=round(ev.born, 1), updated=round(self.clock(), 1),
                   first=ev.first, history=ev.history, stations=sorted(rows.values(), key=lambda r: r["d"]), place=places.describe(s.lat, s.lon))
        if ev.ml:
            out["ml"] = dict(value=round(ev.ml[0], 2), err=round(ev.ml[1], 2), n=ev.ml[2])
        out["intensity"] = self._shaking(s, mag)
        out["mech"] = [m for m in (self._mt_view(ev.mt), self._fm_view(ev.fm)) if m]
        return out

    def snapshot(self, ev, most=24):
        """Çizim için en yakın istasyonların 20 Hz kayıtları (bileşenler kendi en büyük genliğine göre −999…999)."""
        s, out, picked = ev.sol, [], {(p.key, p.ph): round(p.t, 2) for p in ev.members}
        dist = self._dist(s)
        for i in np.argsort(dist):
            d, key = float(dist[i]), self.assoc.keys[i]
            kind = "vel" if "vel" in self.inv[key] else "acc"
            a, b = s.t0 - 5, min(self.waves.ends(key, kind)[0], s.t0 + d / 3.0 + 35)
            if len(out) >= most or d > 600:
                break
            if b - a < 15 + d / 8:
                continue
            x, ok = self.waves.window(key, a, b, kind, sps=20)
            if ok[0]:
                x = sosfilt(butter(2, 0.7 if (ev.mag[0] or 0) < 4.5 else 0.1, "hp", fs=20, output="sos"), x - x[:, :1], axis=-1)
                top = np.abs(x).max(1)
                out.append(dict(key=key, d=round(d, 1), t=round(a, 2), sps=20, kind=kind, p=picked.get((key, 0)), s=picked.get((key, 1)), peak=[float(f"{v:.3g}") if o else None for v, o in zip(top, ok)],
                                x=[np.round(c / (v + 1e-30) * 999).astype(int).tolist() if o else None for c, v, o in zip(x, top, ok)]))
        return out

    def last(self, key):
        """İstasyonun son verisinin zamanı (veri yoksa 0)."""
        return max((e for kind in ("vel", "acc") for e in self.waves.ends(key, kind)[:1]), default=0.0)

    def trace(self, key, seconds=300):
        """Canlı izleme için istasyonun son dakikaları (düşey, 10 Hz)."""
        end = self.last(key) if key in self.inv else 0
        if not end:
            return None
        kind = "vel" if "vel" in self.inv[key] and self.waves.ends(key, "vel")[0] else "acc"
        x, ok = self.waves.window(key, end - seconds, end, kind, sps=20)
        y = sosfilt(butter(2, 0.7, "hp", fs=20, output="sos"), x[0] - x[0, 0])[::2]
        top = float(np.abs(y[20:]).max())
        return dict(key=key, t=end - seconds, sps=10, kind=kind, peak=top, x=np.round(np.clip(y / (top + 1e-30), -1, 1) * 999).astype(int).tolist()) if ok[0] else None

    @staticmethod
    def _shaking(s, mag):
        top = intensity.predict(mag, max(s.depth, 2.0))
        towns = [dict(t, i=round(intensity.predict(mag, math.hypot(t["d"], s.depth)), 1)) for t in places.around(s.lat, s.lon, 300)]
        return dict(max=round(top, 1), roman=intensity.roman(top), radii={lv: round(r) for lv in range(3, 10) if (r := intensity.radius(mag, s.depth, lv - 0.5)) >= 1},
                    towns=sorted((t for t in towns if t["i"] >= 2.5), key=lambda t: (-round(t["i"]), -t["pop"]))[:24])

    @staticmethod
    def _planes(m):
        _, p, b, t = mechanism.axes(m.m)
        return dict(planes=[[round(x) for x in q] for q in (m.plane1, m.plane2)], style=mechanism.style(m.m),
                    axes={n: [round(x) for x in mechanism.plunge(v)] for n, v in zip("PBT", (p, b, t))}, quality=m.quality, spread=round(m.spread, 1))

    def _mt_view(self, m):
        if m is None:
            return None
        u = np.abs(m.m).max()
        return self._planes(m) | dict(kind="mt", m=[round(float(x / u), 4) for x in (m.m[0, 0], m.m[1, 1], m.m[2, 2], m.m[0, 1], m.m[0, 2], m.m[1, 2])], scale=float(u),
                                      mw=round(m.mw, 2), depth=m.depth, dc=round(m.dc), vr=round(m.vr), shift=m.shift, gap=round(m.gap), curve=[[z, round(v)] for z, v in m.curve],
                                      fits=[dict(key=k, d=round(d), az=round(az), vr=round(v), lag=lag, data=self._norm(x, x), syn=self._norm(y, x)) for k, d, az, v, lag, x, y in m.fits[:16]])

    def _fm_view(self, m):
        if m is None:
            return None
        return self._planes(m) | dict(kind="fm", m=[round(float(x), 4) for x in (m.m[0, 0], m.m[1, 1], m.m[2, 2], m.m[0, 1], m.m[0, 2], m.m[1, 2])], n=m.n, misfit=round(m.misfit, 2))

    @staticmethod
    def _norm(x, ref):
        """Çizim için kaydın kendi en büyük genliğine göre −100…100 tam sayılar."""
        return np.round(x / (np.abs(ref).max() + 1e-30) * 100).astype(int).tolist()
