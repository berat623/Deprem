/* Canlı çözüm motoru: dalga kayıtları → P/S pikleri → deprem → konum, büyüklük, şiddet, fay düzlemi.
   Tek iş parçacığında çalışır: `step` kısa bir iş dilimi yapar, sırada iş kaldıysa true döner. Dalga seçici her pencerede değil,
   ön tetikleyicinin (gate.js) uyandığı, bilinen bir depremin dalgasının beklendiği ya da şüphe doğan yerlerde çalışır. Zamanlar epoch saniyesidir. */
import { Associator, FAR, QMIN, SNR3, VAGUE, keysOf } from "./associate.js";
import { absmax, butter, mean, quantile, sosfilt } from "./dsp.js";
import { Gate } from "./gate.js";
import { RAD, azimuth, dist } from "./geo.js";
import * as intensity from "./intensity.js";
import { Learner } from "./learn.js";
import * as magnitude from "./magnitude.js";
import * as mechanism from "./mechanism.js";
import * as moment from "./moment.js";
import { SURE, WEAK, echo } from "./twin.js";
import { records } from "./mseed.js";
import { seek } from "./guide.js";
import { RISE, peaks } from "./picker.js";
import { LEAD, TAIL } from "./polar.js";
import { P, PG, S, SG, XMAX, buildTable, lookup, takeoff } from "./ttimes.js";
import { Waves } from "./waves.js";

/* region: yayımlanan bölge (enlem, boylam sınırları); lag: arşivlerin olağan gecikmesi (s) */
export const config = { region: [33.5, 43.5, 23.5, 46.5], lag: 300 };
export const REV = 3.1;                                                         // hız modeli, istasyon düzeltmeleri ve büyüklük formülünün sürümü: değişince saklı depremler açılışta yeniden çözülür (revise). Kesri okuma tanımınınki (learn.js, SHARP): yeniden çözdürmez
const SPAN = 30.01, WORK = 4, QUEUE = 2000;                                     // seçici penceresi (s); bir adımda en çok pencere; bekleyen çağrı sınırı (açılışta arşivin 10 dakikası birden gelir)
const AHEAD = 60;                                                               // s; bilgisayarın saati de biraz yanlış olabilir
const POOL = 1800, ACTIVE = 1500, YOUNG = 180;                                  // s; pikler bu kadar saklanır; deprem bu kadar güncellenir; bu yaştan sonra seyrek baştan ilişkilendirilir
const MT_MIN = 2.95, BAND = butter(2, [2, 12], 100);                             // moment tensörü denenecek en küçük büyüklük
/* Kaydın kesildiği tavan (ham sayım): KOERI ve İTÜ'nün aygıtlarının çoğunda 5,2, öteki 24 bitliklerde 8,2, 26 bitliklerde 39 milyon (6 Şubat 2023 ve Aralık 2026 kayıtlarında ölçüldü) */
const rail = key => /^(KO|TU)\./.test(key) ? 5.1e6 : /^(IU|II|IM)\./.test(key) ? Infinity : 7.4e6;
const AFTER = [1.2, 3, 7, 14, 24], LATE = [4, 24];                              // s; tetikten sonra seçicinin çalıştığı anlar: canlıda, toplu gelen kayıtta
const AIM = [4, 9, 14];                                                         // s; dalganın beklendiği yere bakan pencereler: seçici aynı dalgayı bir pencerede görür, ötekinde görmez
const KEEP = { live: 720, archive: 1260 };                                      // s; ham kaydın en uzun saklanma süresi (arşivden tek istekte 1200 s gelebilir); sakin zamanda QUIET kadarı durur (tidy)
const QUIET = { live: 600, flat: 300, strong: 120, archive: 400 }, BUDGET = 20e6;                                // s; canlı düşey, canlı yatay, hız ölçeri olan istasyonun ivmeölçeri, arşiv; bayt (128 MB Cloudflare sınırı için güvenli pay)

export const makeEvent = (sol, members, q, born) => ({
  id: "", sol, members, q, born, sta: new Map(), ml: null, dur: null, early: true, fm: null, rows: "", wave: null, mt: null, mtAt: 0, mtN: 0, asked: new Set(), history: [], first: null, echo: null, reads: new Map(),
  weak: null, dirty: true, checked: 0, thought: 0, stirred: false, shown: null, floor: 0, drawn: 0, plots: new Map() });
/* [değer, tür, belirsizlik, istasyon sayısı] */
export function magOf(ev) {
  if (ev.mt && (!ev.ml || ev.ml[0] >= (ev.mt.quality < "C" ? 3.4 : 4.5))) return [ev.mt.mw, "Mw", 0.1, ev.mt.used.length];           // küçük depremde kaba Mw gürültüyle şişer; kurumlar da küçükte ML verir
  return ev.ml ? [ev.ml[0], ev.early ? "MLp" : "ML", ev.ml[1], ev.ml[2]] : [null, "", null, 0];
}
const round = (x, n = 0) => +x.toFixed(n) + 0, ints = a => Array.from(a, v => Math.round(v) + 0), stamp = t => new Date(t * 1000).toISOString();
/* Hem P'si hem S'si okunan istasyon sayısı */
const both = m => { const s = keysOf(m.filter(p => p.ph)); return [...keysOf(m.filter(p => !p.ph))].filter(k => s.has(k)).length; };

export class Engine {
  constructor({ inv, calibration = {}, places, picker, table = buildTable(), learned = new Learner(table, calibration), assoc = new Associator(inv, table, learned), clock = () => Date.now() / 1000, notify = () => {}, known = () => null, info = () => {}, warn = console.warn }) {
    Object.assign(this, { inv, places, picker, learned, assoc, clock, notify, known, info, warn, tab: table, sites: calibration.stations ?? {}, work: WORK, budget: BUDGET, active: ACTIVE });
    this.kind = Object.fromEntries(Object.entries(inv).map(([k, s]) => [k, "vel" in s ? "vel" : "acc"]));
    this.waves = new Waves(inv, key => "live" in inv[key] ? KEEP.live : KEEP.archive, (...a) => this.listen(...a));
    this.gates = new Map(); this.calls = []; this.unseen = new Map(); this.ran = new Map();                    // ön tetikleyiciler; bekleyen seçici çağrıları; henüz bakılmamış tetikler; bakılmış pencereler
    this.blind = new Set(); this.heard = new Set();                             // düşey sensörü ölü istasyonlar; kaydın sağlam olduğu görülen (istasyon, 10 s'lik dilim)
    this.picks = new Map(); this.fresh = new Map();                             // istasyon → pikler; 2 dakikalık dilim → ilişkilendirilmeyi bekleyen yeni pikler
    this.events = []; this.polar = new Map(); this.unread = new Map(); this.gaps = new Map(); this.swept = this.tied = this.tidied = 0; this.task = null; this.serial = 0; this.windows = 0;
    this.farEvent = makeEvent(null, [], 0, 0);                                  // uzak depremlerin dalgasına ait piklerin sahibi
    this.named = new Set();                                                     // bu çalıştırmada verilen kimlikler
    this.at = {};                                                               // istasyon → komşularının uzaklıkları (nearby)
    this.doubts = []; this.asked = {};                                          // şüpheliler: { sol, keys: sorulacak istasyonlar, q, born }; arşiv → son soru anı
  }

  /* miniSEED kayıtları. → kaydı gelen istasyonlar. Saati ileri kaymış istasyonun kaydı alınmaz: okumaları yanlış ana düşer, sağlığı olduğundan iyi görünür */
  add(bytes) {
    const seen = new Set(), latest = this.clock() + AHEAD;
    for (const r of records(bytes)) if (r.t0 + r.n / r.sps <= latest) try { const got = this.waves.add(r, bytes); if (got) seen.add(got[0]); } catch (e) { this.warn(`${r.key} bozuk kayıt: ${e.message}`); }
    return seen;
  }
  /* Yeni örnekler ön tetikleyiciden geçer (düşey; ölüyse ilk yatay) */
  listen([key, kind, i], x, i0, n, sps) {
    if (kind !== this.kind[key] || i !== +this.blind.has(key)) return;
    let g = this.gates.get(key);
    if (!g || g.sps !== sps) this.gates.set(key, g = new Gate(sps));
    const t = g.feed(x, i0, n);
    if (t === null) return;
    const live = "live" in this.inv[key];
    this.calls.push({ key, t, ends: (live ? AFTER : LATE).map(a => t + a), rank: live ? 0 : 2 });
    if (!this.unseen.has(key)) this.unseen.set(key, []);
    this.unseen.get(key).push(t);
  }
  end(key) { return this.waves.ends(key, this.kind[key])[+this.blind.has(key)] ?? 0; }
  /* Kayıt aygıtın tavanına vurmuş mu? */
  clipped(key, a, b, kind = "vel") { const top = this.waves.peak(key, a, b, kind, Math.min(rail(key), 3.8e7)); return top > rail(key) && top < 8.4e6 || top > 3.8e7 && top < 4.1e7 || top > 2.1e9; }
  /* Hızölçeri tavana yaklaştı mı, yanındaki ivmeölçer gerekebilir mi? */
  loud(key, a = 0, b = Infinity) { return "acc" in this.inv[key] && "vel" in this.inv[key] && this.waves.peak(key, a, b, "vel", rail(key) / 2) > 0; }

  step() {
    const now = this.clock();
    if (now - this.swept > 60) this.sweep(now);
    let ready = this.pick(now);
    if (now - this.tidied >= 10) this.tidy(now);
    if (this.tie(now, ready)) ready = true;
    for (const ev of [...this.events]) try { this.review(ev, now); } catch (e) { this.warn(`${ev.id || "deprem"} işlenemedi: ${e.stack}`); }        // bir depremdeki hesap hatası ötekileri bekletmesin
    if (this.task) this.slice();
    return this.hear() || ready || this.task !== null || this.fill();
  }
  /* from: bundan eskiler unutulur */
  sweep(now, from = now - POOL) {
    this.swept = now;
    this.doubts = this.doubts.filter(d => d.sol.t0 > from);                     // daha erken unutulursa aynı piklerden yeniden doğar
    for (const h of this.heard) if (h.slice(h.indexOf("|") + 1) * 10 < from) this.heard.delete(h);
    for (const [k, p] of this.picks) this.picks.set(k, p.filter(x => x.t > from));
    for (const [k, r] of this.ran) this.ran.set(k, r.filter(x => x.e > from));
    if (this.polar.size > 20000) this.polar.clear();
    for (const key in this.inv) if (this.kind[key] === "vel" && this.dead(key) !== this.blind.has(key)) {
      if (!this.blind.delete(key)) this.blind.add(key);
      this.gates.delete(key);                                                   // sensör değişti: yatay kayıt baştan dinlenir
    }
  }

  dead(key) { return this.waves.dead(key); }

  /* Sakin zamanda eski ham kayıt tutulmaz; süren depremin ve şüphelilerin çevresindeki istasyonlarda oluş anından öncesine kadar durur.
     Bir kez istenen yatay ve susan istasyonun kaydı da eskir. Bellek sınırı zorlanırsa bu çevre daraltılır */
  tidy(now, budget = this.budget) {
    this.tidied = now;
    const busy = new Map(), recent = o => this.keeps(o, now), { keys, slat, slon } = this.assoc;
    for (const c of this.calls) busy.set(c.key, Math.min(busy.get(c.key) ?? Infinity, c.ends[0] - SPAN - 5));                                    // seçicinin bakacağı pencereler
    const holds = [...this.events.filter(recent).map(e => { const m = magOf(e)[0] ?? 3; return [e.sol, m >= moment.GREAT ? 1200 : m >= 4.5 ? 900 : m >= MT_MIN ? 600 : 350]; }), ...this.doubts.filter(recent).map(d => [d.sol, 200])];
    const far = holds.map(([s]) => keys.map((_, i) => dist(s.lat, s.lon, slat[i], slon[i]))), loud = new Set(keys.filter(k => this.loud(k)));
    for (const share of [1, 0.6, 0.4, 0.25, 0]) {
      const from = new Map(keys.map((k, i) => [k, holds.reduce((t, [s, reach], j) => far[j][i] <= reach * share ? Math.min(t, s.t0 - moment.PRE - 10) : t, busy.get(k) ?? Infinity)]));
      this.waves.trim((k, kind, i, end) => Math.min(from.get(k), this.since(k, kind, i, end, now, loud)));
      if (this.waves.bytes <= budget) return;
    }
    /* İstasyon sayısı arttığında sakin eşik de bütçeyi aşabilir: seçici kuyruğunu bozmadan sakin süreleri orantılı daralt */
    for (const scale of [0.75, 0.55, 0.4]) {
      this.waves.trim((k, kind, i, end) => Math.min(busy.get(k) ?? Infinity, this.since(k, kind, i, end, now, loud, scale)));
      if (this.waves.bytes <= budget) return;
    }
  }
  /* Depremin ya da şüphelinin çevresindeki kayıt saklansın mı? Yeniden açılışta deprem dakikalar sonra bulunur */
  keeps(o, now) { return now - o.sol.t0 < KEEP.live || now - o.born < 300; }
  /* Sakin zamanda kaydın saklandığı ilk an */
  since(k, kind, i, end, now, loud, scale = 1) { return Math.max(end, now - 600) - scale * (kind === "acc" && this.kind[k] === "vel" && !loud.has(k) ? QUIET.strong : !("live" in this.inv[k]) ? QUIET.archive : i && !this.blind.has(k) ? QUIET.flat : QUIET.live); }

  /* ---- pikleme ---- */

  /* Hazır çağrıların en önemlilerine seçiciyi uygular. → sırada hazır çağrı kaldı mı */
  pick(now) {
    for (const ev of this.events) if (now - (ev.aimed ?? 0) >= (now - ev.born < YOUNG ? 2 : 10)) { ev.aimed = now; this.aim(ev.sol, magOf(ev)[0] ?? 3, ev.members, now - ev.born < 900 && (magOf(ev)[0] ?? 0) >= 3.5); }
    for (const d of this.doubts) if (now - (d.aimed ?? 0) >= 5) { d.aimed = now; this.aim(d.sol, 0, []); }
    const ready = this.calls.filter(c => this.end(c.key) >= c.ends[0]).sort((a, b) => a.rank - b.rank || b.t - a.t);
    if (ready.length > QUEUE) { const drop = new Set(ready.splice(QUEUE)); this.calls = this.calls.filter(c => !drop.has(c)); this.warn(`seçici yetişemiyor: ${drop.size} çağrı atlandı`); }
    for (const c of ready.slice(0, this.work)) {
      const end = this.end(c.key), bulk = c.rank !== 0 || end > c.t + 26, e = bulk ? c.ends[0] : end;
      c.ends = bulk ? c.ends.slice(1) : c.ends.filter(x => x > end);
      const seen = this.look(c.key, e, now), wait = this.unseen.get(c.key);
      if (wait) this.unseen.set(c.key, wait.filter(t => t !== c.t));
      if (c.rank % 2 === 0 && e >= c.t + 3 && !seen.some(t => t > c.t - 3)) c.ends = [];                       // yanlış uyanma
      if (!c.ends.length) this.calls.splice(this.calls.indexOf(c), 1);
    }
    return ready.length > this.work;
  }

  /* e'de biten 30 saniyelik pencere. → bulunan bütün varışların anları */
  look(key, e, now) {
    const kind = this.kind[key], s = e - SPAN, seen = [], [x, ok] = this.frame(key, e), flat = ok[1] || ok[2];
    if (!this.ran.has(key)) this.ran.set(key, []);
    this.ran.get(key).push({ e, flat });
    if (!ok[0]) return seen;
    this.windows++;
    const probs = this.picker.probs(x, flat);
    let y = null;
    for (const ph of flat ? [0, 1] : [0]) for (const [t, prob] of peaks(probs[ph], 0.3, 100, ph && RISE)) if (t > 1 && (t < 29.6 || prob >= 0.5) && this.continuous(key, s + t)) {
      if (!ph) y ??= sosfilt(BAND, x[0].map(v => v - x[0][0])).map(Math.abs);
      const p = this.clipped(key, s + t - 30, s + t - 1, kind) ? null : this.merge(key, ph, s + t, prob, ph ? 0 : snr(y, t));       // kesik kaydın köşeleri varış gibi görünür
      seen.push(s + t);
      if (!p) continue;
      const w = Math.floor(p.t / 120);
      if (!this.fresh.has(w)) this.fresh.set(w, { since: now, picks: new Set() });
      this.fresh.get(w).picks.add(p);
    }
    return seen;
  }

  /* Seçicinin e'de biten penceresi: hız, düşeyi ölü istasyonda düşeyin yerine yatay. → [bileşenler, hangileri var] */
  frame(key, e) {
    const [x, ok] = this.waves.window(key, e - SPAN, e, this.kind[key]);
    if (this.blind.has(key)) { x[0] = x[1]; ok[0] = ok[1]; }
    if (this.kind[key] === "acc") for (const c of x) { const m = mean(c); let v = 0; for (let i = 0; i < c.length; i++) c[i] = (v += c[i] - m) * 0.01; }
    return [x, ok];
  }

  /* Çizilen bir istasyonda okunmamış P ve S'yi, yeri artık bilinen depremin dalgasının beklendiği anda arar (guide.js): boş kalan adımda bir istasyon. Yatayı gelmemiş istasyonda S düşeyden okunur. → aradı mı */
  fill() {
    const [[id, gap] = []] = this.gaps;
    if (!id) return false;
    const { ev, key, times, have } = gap;
    this.gaps.delete(id);
    if (!this.events.includes(ev)) return true;
    const got = [null, null], d = this.around(ev.sol)[0][this.assoc.idx.get(key)], [tp, ts] = times, first = Math.max(tp - 20, Math.min(tp - 9, ts - 22)) + SPAN;
    for (const [e, phases] of ts < first - 3 ? [[first, [0, 1]]] : [[first, [0]], [ts + 12, [1]]]) {
      const [x, ok] = this.frame(key, e);
      if (!ok[0]) continue;
      for (const c of [1, 2]) if (!ok[c]) x[c] = x[0];
      this.windows++;
      const probs = this.picker.probs(x);
      for (const ph of phases) { const r = seek(probs[ph], times[ph] - e + SPAN, d, ph); if (r) got[ph] = r[0] + e - SPAN; }
    }
    if (got[0] && got[1] && got[1] < got[0] + 0.5) got[1] = null;
    ev.reads.set(key, { times, have, got });
    if (![...this.gaps.values()].some(g => g.ev === ev)) ev.drawn = 0;           // çizim yeni okumalarla yenilenir
    return true;
  }
  /* Dalganın istasyona beklenen varış anları: [P, S] */
  expect(s, i) { const key = this.assoc.keys[i], d = this.around(s)[0][i]; return [P, SG].map((c, ph) => s.t0 + lookup(this.tab, d, s.depth, c) + this.learned.delay(key, ph, s.lat, s.lon)); }

  /* Dalganın beklendiği istasyonlara bakılır: zayıf varışlar ön tetikleyiciyi uyandırmaz. mag 0: yeri belirsiz şüpheli. watch: artçı izlemesi, yakın istasyonlar aralıksız okunur */
  aim(s, mag, members, watch = false) {
    const [d, order] = this.around(s), far = mag ? magnitude.reach(mag) : 120, got = new Set(members.filter(p => p.prob > 0.5).map(p => `${p.key}|${p.ph}`));
    let near = 0;
    for (const i of order) {
      if (d[i] > far) break;
      const key = this.assoc.keys[i], end = this.end(key), ran = this.ran.get(key) ?? [];
      if (!end) continue;
      const covered = (a, b, flat) => ran.some(r => r.e >= a && r.e <= b && (!flat || r.flat)) || this.calls.some(c => c.key === key && c.rank === 1 && c.ends.some(e => e >= a && e <= b));
      const flat = this.waves.ends(key, this.kind[key]).slice(1), up = +this.blind.has(key), held = (e, ph) => [[up], [1, 2]].slice(0, 1 + ph).every(list => list.some(c => this.waves.holds(key, this.kind[key], c, e - SPAN, e)));       // kayıt gelmiş ama bellekten bırakılmış olabilir
      for (const [ph, col, a, b] of [[0, P, 4, 26], [1, SG, 6, 25]].slice(0, mag ? 2 : 1)) {
        const t = s.t0 + lookup(this.tab, d[i], s.depth, col), last = ph ? Math.min(end, ...flat.filter(e => e > t - 25)) : end;
        if (last < t + a || got.has(`${key}|${ph}`) || ph && !flat.some(e => e >= t + a) || covered(t + a - 1, t + b, ph)) continue;
        const ends = AIM.slice(0, members.length < 12 ? 3 : 1).map(x => t + a + x).filter(e => e <= last), looks = (ends.length ? ends : [last]).filter(e => held(e, ph));
        if (looks.length) this.calls.push({ key, t, ends: looks, rank: 1 });
      }
      if (!mag) for (let e = s.t0 + 14; e <= Math.min(s.t0 + 44, end, ...flat.filter(v => v > s.t0)); e += 6) if (flat.some(v => v >= e) && held(e, 1) && !covered(e - 2, e + 2, true)) this.calls.push({ key, t: e, ends: [e], rank: 1 });       // S, geçebileceği bütün sürede aranır
      if (watch && d[i] < 150 && near++ < 12) {
        const from = Math.max(s.t0, ...ran.map(r => r.e), ...this.calls.filter(c => c.key === key).flatMap(c => c.ends));
        for (let e = Math.max(from, end - 300) + ("live" in this.inv[key] ? 8 : 20); e <= end; e += 20) this.calls.push({ key, t: e, ends: [e], rank: 3 });
      }
    }
  }

  /* Veri başlangıcı ve kopma sonrası basamak bütün istasyonlarda aynı anda sahte varış üretir: öncesi dolu olmalı */
  continuous(key, t) { return this.waves.ring(key, this.kind[key], +this.blind.has(key)).filled(t - 4, t - 0.1) >= 1; }

  picksOf(key) { if (!this.picks.has(key)) this.picks.set(key, []); return this.picks.get(key); }
  pickAt(key, ph, t, prob, snr) { return { id: this.serial++, key, ph, t, prob, snr, ev: null }; }
  /* Aynı varışın pencereden pencereye tekrarını birleştirir, en güvenilir okumayı tutar. → yeni ya da iyileşen pik */
  merge(key, ph, t, prob, snr) {
    const list = this.picksOf(key), p = list.find(p => p.ph === ph && Math.abs(p.t - t) < (ph ? 1.5 : 1));
    if (!p) { const q = this.pickAt(key, ph, t, prob, snr); list.push(q); return q; }
    const risen = p.snr < SNR3 && SNR3 <= snr;                                  // veri geldikçe sinyal belirginleşir
    p.snr = Math.max(p.snr, snr);
    if (prob <= p.prob + 0.02) return risen ? p : null;
    if (p.ev && Math.abs(p.t - t) > 0.03) p.ev.dirty = true;
    p.t = t; p.prob = prob;
    return p;
  }

  /* İstasyon t anında gerçekten kayıt yapıyor ve o an taranmış mıydı? */
  alive(key, t) {
    if (!((this.gates.get(key)?.end ?? 0) >= t + 3) || this.unseen.get(key)?.some(w => Math.abs(w - t) < 15)) return false;
    const slot = `${key}|${Math.floor(t / 10)}`;
    if (this.heard.has(slot)) return true;
    const r = this.waves.ring(key, "vel", +this.blind.has(key));
    if (!r || r.filled(t - 2, t + 3) <= 0.8) return false;
    const d = r.get(t - 2, t + 3).filter(v => v === v);
    if (d.every(v => v === d[0])) return false;
    this.heard.add(slot);
    return true;
  }

  /* ---- ilişkilendirme ---- */

  /* Bekleyen yeni piklerden bir dilimi işler: canlı olanlar hemen, toplu gelen arşiv pikleri seçicinin işi bitince. → dilim kaldı mı */
  tie(now, busy) {
    const due = [...this.fresh].filter(([w, f]) => now - this.tied >= 1 && (!busy || now - f.since >= 4 || now - 120 * w < 240)).sort((a, b) => b[0] - a[0]);
    if (!due.length) return false;
    const fresh = [...due[0][1].picks];
    this.fresh.delete(due[0][0]);
    this.attach();
    this.rethink(fresh, now);
    this.associate(fresh, now);
    if (due.length === 1) this.tied = now;
    return due.length > 1;
  }
  *pool() { for (const ps of this.picks.values()) yield* ps; }
  pooled(test) { const out = []; for (const p of this.pool()) if (test(p)) out.push(p); return out; }
  sees = (key, t) => this.alive(key, t);

  /* Yeni pikleri bilinen depremlere bağlar, gerekiyorsa yeniden konumlar */
  attach() {
    for (const ev of [...this.events].sort((a, b) => b.q - a.q)) for (let k = 0, s = ev.sol; k < 2; k++) {
      const m = this.assoc.witnesses(s, this.assoc.match(s, this.pooled(p => (!p.ev || p.ev === ev) && s.t0 - 4 < p.t && p.t < s.t0 + 260)), this.sees);
      if (keysOf(m).size < 3 || m.length === ev.members.length && m.every(p => ev.members.includes(p)) && !ev.dirty) break;
      s = this.assoc.solve(m, [s.lat, s.lon], null, this.sound(ev));
      this.assign(ev, s, m);
    }
  }
  sound(ev) { return ev.mt?.quality < "C" ? ev.mt : null; }
  assign(ev, sol, members) {
    for (const p of ev.members) p.ev = null;
    for (const p of members) p.ev = ev;
    Object.assign(ev, { sol, members, dirty: true, checked: 0 });
  }

  /* Depremi çevresindeki bütün piklerle baştan ilişkilendirir (gençken sık, sonra seyrek): az istasyonlu ilk çözüm yanlış yere oturmuş ya da deprem ikiye bölünmüş olabilir */
  rethink(fresh, now) {
    for (const ev of [...this.events].sort((a, b) => a.born - b.born)) {
      const s = ev.sol;
      ev.stirred ||= fresh.some(p => p.ev !== ev && s.t0 - 10 < p.t && p.t < s.t0 + 200);
      if (!this.events.includes(ev) || !ev.stirred || now - ev.thought < (now - ev.born < YOUNG ? 3 : 15)) continue;
      ev.thought = now; ev.stirred = false;
      const rivals = this.events.filter(e => e !== ev && Math.abs(e.sol.t0 - s.t0) < 40 && (now - e.born < YOUNG || keysOf(e.members).size <= 8 || e.early) && dist(e.sol.lat, e.sol.lon, s.lat, s.lon) < 350), free = [null, ev, ...rivals];
      const [best] = this.assoc.run(this.pooled(p => free.includes(p.ev) && s.t0 - 30 < p.t && p.t < s.t0 + 200), this.sees, { limit: 1, fresh: ev.members });
      if (!best || best[2] < 1.05 * Math.max(...[ev, ...rivals].map(e => this.assoc.quality(e.sol, e.members, this.sees))) + 0.1) continue;
      const [, members] = best, sol = this.sound(ev) ? this.assoc.solve(members, [best[0].lat, best[0].lon], null, this.sound(ev)) : best[0];
      const kept = members.filter(p => p.ev === ev).length, sure = both(members) >= Math.max(2, both(ev.members) + 1);              // S−P farkı, yalnız P'den güçlü kanıttır
      if (kept < (sure ? 3 : ev.members.length / 2) || !sure && keysOf(members).size < keysOf(ev.members).size) continue;          // başka bir deprem ya da daha az tanık
      this.assign(ev, sol, members);
      for (const e of rivals) {
        const rest = e.members.filter(p => p.ev === e);
        if (rest.length === e.members.length) continue;
        e.members = rest;
        if (keysOf(rest).size >= 3) {
          this.assign(e, this.assoc.solve(rest, [e.sol.lat, e.sol.lon], null, this.sound(e)), rest);
          if (this.assoc.check(e.sol, rest, this.sees)) continue;
        }
        this.withdraw(e);
      }
    }
  }

  /* Pik, bilinen bir depremin o istasyondaki dalga katarında (P'den Lg sonuna; çok uzakta yalnız P'de) mı? Bunlar yeni deprem kurmamalı */
  busy(p) { return this.events.some(ev => this.within(p, ev.sol, magOf(ev)[0], 1.1 * Math.max(...ev.sol.dist ?? []))); }
  /* size: büyüklük; bilinmiyorsa 3,5 sayılır, dalga da en az P'sinin görüldüğü uzaklığa (far, km) kadar gider */
  within(p, s, size, far) {
    const { lat, lon } = this.inv[p.key], dt = p.t - s.t0, mag = size || 3.5, more = 2.6 * 10 ** (0.5 * (mag - 5));           // s; kırılma sürdükçe dalga da sürer (M7,8'de bir dakika)
    if (!(dt > -5 && dt < 260 + more)) return false;
    const d = dist(s.lat, s.lon, lat, lon), first = lookup(this.tab, d, s.depth, P);
    return d < Math.max(150 * (mag - 1), size ? 0 : far) && first - 5 < dt && dt < Math.max(lookup(this.tab, d, s.depth, SG) + 5, d / 2.9 + 8) + more || d < Math.min(XMAX, 10 ** (0.42 * mag + 1.3)) && Math.abs(dt - first) < 3 + 0.004 * d;
  }

  /* Ağdan geçen düz dalgayı kaynağına bırakır: bilinen bir depremse ona, değilse uzak bir depreme. Dalgadan kurulmuş küçük sahte depremler geri çekilir */
  setApart(picks, slow) {
    for (let k = 0; k < 3; k++) {
      const wave = new Set(this.assoc.distant(picks, slow));
      if (!wave.size) return;
      const free = [null, this.farEvent], source = this.events.find(ev => this.assoc.explains(ev.sol, [...wave]));
      for (const ev of [...this.events]) {
        const first = ev.members.filter(p => !p.ph), hit = first.filter(p => wave.has(p)).length;
        if (ev !== source && both(ev.members) < 2 && 0.6 * first.length < hit && hit < wave.size / 2) this.withdraw(ev);                         // iki istasyonda S−P farkı tutan yerel depremdir; dalganın çoğunu taşıyan, gerçek bir büyük depremin ilk hâli olabilir
      }
      for (const p of wave) if (free.includes(p.ev)) p.ev = source && this.assoc.residual(source.sol, p)[1] < FAR[0] ? null : this.farEvent;
      picks = picks.filter(p => !wave.has(p));
    }
  }

  /* Sahipsiz piklerden yeni deprem arar; yalnız yeni pik düşen zaman dilimlerinde */
  associate(fresh, now) {
    const tried = new Set();
    for (const w of [...new Set(fresh.filter(p => !p.ev).map(p => Math.floor(p.t / 120)))].sort((a, b) => a - b)) {
      const a = w * 120 - 130, b = w * 120 + 250, skip = new Set(), around = this.pooled(p => a < p.t && p.t < b);
      this.setApart(around, 1 / 9.3);
      for (let k = 0; k < 8; k++) {
        const [found] = this.assoc.run(this.pooled(p => !p.ev && a < p.t && p.t < b && !skip.has(p) && !this.busy(p)), this.sees, { limit: 1, fresh, tried });
        if (!found) break;
        const [sol, members, q] = found;
        if (this.joined(sol, members, both(members) >= 3 ? 50 : 120)) { members.forEach(p => skip.add(p)); continue; }                         // üç S−P farkı yeri kesinleştirir: aynı anda olan başka bir deprem
        const ev = makeEvent(sol, members, q, now);
        this.assign(ev, sol, members);
        this.events.push(ev);
      }
      this.follow(fresh, a, b, now);
      this.setApart(around, 1 / 7.6);                                           // Pn hızında geçen, kaynağı bölgede bulunamayan dalga (İran, İtalya…)
    }
    this.repeats(fresh, now);
    for (const [s, m, q] of this.assoc.doubts) this.suspect(s, m, q);
    this.assoc.doubts = [];
    /* Seyrek ağda küçük deprem yalnız iki komşu istasyonda açık görülür: ilk varılanın çevresine bakılır */
    for (const p of fresh) if (!p.ev && !p.ph && p.prob >= 0.8 && p.snr >= 10 && !this.busy(p)) {
      const at = this.inv[p.key], pair = this.pooled(o => {
        if (o.ev || o.ph || o.prob < 0.5 || o.snr < 6 || Math.abs(o.t - p.t) > 20) return false;
        const { lat, lon } = this.inv[o.key], d = dist(at.lat, at.lon, lat, lon);
        return d > 3 && d < 100 && Math.abs(o.t - p.t) < d / 5 + 0.5;           // aynı yerdeki iki istasyon aynı gürültüyü duyar
      })[0];
      if (!pair) continue;
      const one = pair.t < p.t ? pair : p, { lat, lon } = this.inv[one.key];
      this.suspect({ lat, lon, depth: 10, t0: one.t - 2 }, [p, pair], 0.5);
    }
  }

  /* Bir depremin dalgaları sürerken olan ikinci deprem (artçı, deprem fırtınası). Kuyruktaki okumalar olağan aramaya girmez, S'ler ve yankılar sahte deprem kurardı; burada kanıt yüksek tutulur:
     en az dört istasyonda P, ikisinde S, kalite eşiğin bir buçuk katı ve okumaların en çok üçte biri sürmekte olan depremlerin dalgasıyla açıklanabilir */
  follow(fresh, a, b, now) {
    const free = this.pooled(p => !p.ev && a < p.t && p.t < b), news = fresh.filter(p => !p.ev && a < p.t && p.t < b && this.busy(p));
    if (!news.length || keysOf(free.filter(p => !p.ph && p.prob >= 0.5)).size < 4 || !free.some(p => p.ph)) return;
    const [found] = this.assoc.run(free, this.sees, { limit: 1, fresh: news });
    if (!found) return;
    const [sol, members, q] = found, seen = this.briefOf({ sol, members }, "");
    if (q < 1.5 * QMIN || both(members) < 2 || keysOf(members.filter(p => !p.ph)).size < 4) return;
    for (const e of this.events) if (Math.abs(e.sol.t0 - sol.t0) < 300) { const { own, n } = shared(seen, e.sol, this.tab); if (own > n / 3 || Math.abs(e.sol.t0 - sol.t0) < 4 && dist(e.sol.lat, e.sol.lon, sol.lat, sol.lon) < 120) return; }
    const ev = makeEvent(sol, members, q, now);
    this.assign(ev, sol, members);
    this.events.push(ev);
  }

  /* Aynı anda, yakında bir deprem varsa aynı deprem ikiye bölünmüştür: ikisinin okumaları baştan ilişkilendirilir. → var mı */
  joined(sol, members, apart) {
    const near = this.events.filter(e => Math.abs(e.sol.t0 - sol.t0) < 15 + e.sol.rms && dist(e.sol.lat, e.sol.lon, sol.lat, sol.lon) < apart);
    if (!near.length) return false;
    const ev = near.reduce((x, y) => y.q > x.q ? y : x), [best] = this.assoc.run([...ev.members, ...members], this.sees, { limit: 1 });
    if (best && best[2] > ev.q) this.assign(ev, best[0], best[1]);
    return true;
  }

  /* Yalnız iki istasyonda açık görülen küçük deprem: ikisinin de P ve S'si okunmuş, farkları aynı yerdeki eski bir depreminkiyle örtüşüyorsa orada yeni bir depremdir.
     İstasyonlar birbirine, depremin uzaklığının yarısından yakınsa varış farkı yönü göstermez */
  repeats(fresh, now) {
    const near = fresh.filter(p => !p.ev).map(p => p.t), all = near.length ? this.pooled(p => !p.ev && p.prob >= 0.4 && (p.ph || p.snr >= SNR3) && near.some(t => Math.abs(p.t - t) < 60) && !this.busy(p)) : [];
    const two = all.filter(p => !p.ph).flatMap(p => all.filter(q => q.ph && q.key === p.key && q.t > p.t + 0.5 && q.t < p.t + 30).map(q => [p, q])).sort((a, b) => b[0].prob + b[1].prob - a[0].prob - a[1].prob).slice(0, 40);          // büyük bir dizide yüzlerce çift olur, açık olanlar yeter
    for (const [i, a] of two.entries()) for (const b of two.slice(i + 1)) {
      const members = [...a, ...b], [p, q] = [a, b].map(([p]) => this.inv[p.key]), gap = dist(p.lat, p.lon, q.lat, q.lon);
      if (Math.abs(a[0].t - b[0].t) > gap / 5 + 0.5 || gap > 9 * (a[1].t - a[0].t + b[1].t - b[0].t) + 10) continue;                         // tek bir depremin dalgası olamaz
      const like = members.every(p => !p.ev) && mean(members.map(p => p.prob)) >= 0.6 && members.some(p => fresh.includes(p)) && this.repeat(members);
      if (!like) continue;
      const sol = this.assoc.solve(members, [like.lat, like.lon]);
      if (sol.rms > 1 || gap < Math.max(6, ...sol.dist) / 2 || !this.echoes(sol, members) || this.joined(sol, members, 120)) continue;
      const ev = Object.assign(makeEvent(sol, members, 0, now), { echo: members });
      this.assign(ev, sol, members);
      this.events.push(ev);
    }
  }
  repeat([p, s, q, r]) { return this.learned.repeat([p.key, p.t, s.t], [q.key, q.t, r.t]); }
  /* Tekrarın kanıtı sürüyor mu: okumalar depremde duruyor, sonradan düzeltilen anları da eski depreminkilerle örtüşüyor, ona en yakın çalışan istasyon da onu görmüş;
     istasyonların öbür yakasındaki ikizinde deprem en az iki kat seyrek (190 depremin ikişer istasyonuyla denendi: kalan 167 yerin hepsi doğru) */
  echoes(s, echo, members = echo) {
    const [first] = this.assoc.around(s, members, this.sees)[0], like = this.repeat(echo);
    if (!like || dist(s.lat, s.lon, like.lat, like.lon) > 15 || !echo.every(p => members.includes(p)) || !members.some(p => p.key === this.assoc.keys[first])) return false;
    const twin = this.assoc.mirror(s, members);
    return dist(s.lat, s.lon, ...twin) <= 15 || this.learned.pull(...twin) > this.learned.pull(s.lat, s.lon) + 0.7;
  }

  /* Kanıtı yetmeyen aday: arşiv yalnız düşey tarandığı için S görünmez. Üyelerin ve en yakın istasyonların yatayları istenir */
  suspect(s, members, q) {
    const same = o => Math.abs(o.t0 - s.t0) < 20 && dist(o.lat, o.lon, s.lat, s.lon) < 120;
    if (this.events.some(e => same(e.sol)) || this.doubts.some(d => same(d.sol) && d.q > q - 0.1)) return;
    const left = this.doubts.filter(d => same(d.sol)).flatMap(d => [...d.keys]);                               // öncekinin henüz sorulmamış istasyonları
    this.doubts = this.doubts.filter(d => !same(d.sol));
    const [d, order] = this.around(s), near = order.filter(i => d[i] < 100 && this.assoc.sensitive[i]).slice(0, 6).map(i => this.assoc.keys[i]);
    this.doubts.push({ sol: s, keys: new Set([...near, ...members.map(p => p.key), ...left].filter(k => !("live" in this.inv[k]))), q, born: this.clock() });
    this.info(`şüpheli: ${stamp(s.t0).slice(11, 19)}, ${s.lat.toFixed(2)} K ${s.lon.toFixed(2)} D, ${keysOf(members).size} istasyon, kalite ${q.toFixed(1)}`);
  }

  /* ---- depremin yaşam döngüsü ---- */

  review(ev, now) {
    const age = now - ev.born;
    if (now - ev.checked >= (age < 120 ? 1 : age < 600 ? 5 : 15)) {
      ev.checked = now;
      ev.q = this.assoc.quality(ev.sol, ev.members, this.sees);
      const sound = (ev.members.length >= 12 ? ev.q >= QMIN : this.assoc.check(ev.sol, ev.members, this.sees) > 0 || ev.echo && this.echoes(ev.sol, ev.echo, ev.members)) && this.felt(ev);
      ev.weak = sound ? null : ev.weak ?? now;
      if (ev.weak !== null && now - ev.weak > 40) return this.withdraw(ev);
      if (this.measure(ev) || ev.dirty || ev.unread || age < 120) this.firstMotion(ev);
      this.moment(ev);
      ev.dirty = false;
      this.publish(ev, now);
    }
    if (now - ev.sol.t0 > this.active && age > 300) {
      this.drop(ev);
      if (ev.shown) for (const e of this.views(ev, "kesin")) { this.learned.add(e); this.notify("final", e); }
    }
  }

  /* Yatay kaydı da gelmiş, S penceresi tamamlanan yakın istasyonların en az üçte biri gürültü üstünde sinyal görmüş olmalı.
     Okumaların üçte biri de bu büyüklüğün görülebileceği uzaklıkta olmalı: veri yeni başlarken yakın istasyonların sustuğu bilinmez.
     Çok tanıklı depremde ve büyük bir depremden sonraki on dakikada aranmaz: orada "gürültü" öncekinin kuyruğudur */
  felt(ev) {
    const { dist: all } = ev.sol, far = 1.5 * magnitude.reach(magOf(ev)[0] ?? 9);
    const clear = new Set(ev.members.filter(p => p.ph && p.prob > 0.5).map(p => p.key));                       // S'si açıkça okunan istasyon da görmüştür
    const done = [...keysOf(ev.members)].filter(k => { const r = ev.sta.get(k); return r?.stage === "S" && r.final && r.n > 1 && r.d < 250; }).map(k => ev.sta.get(k).ml !== null || clear.has(k));
    const coda = this.events.some(e => { const dt = ev.sol.t0 - e.sol.t0; return dt > 0 && dt < 600 && (magOf(e)[0] ?? 0) >= 4; });
    return coda || ev.q >= 3 * QMIN || all.filter(d => d < far).length >= all.length / 3 && (done.length < 3 || done.filter(v => v).length >= Math.max(2, done.length / 3));
  }

  /* Olayı listeden çıkarır. Pikleri olayda kalır: aynı piklerden yeniden deprem kurulmaz */
  drop(ev) { this.events.splice(this.events.indexOf(ev), 1); }
  /* Yayından çeker. Okumaları serbest kalır: yeni bir okumayla birlikte yine inandırıcı olurlarsa deprem geri gelir */
  withdraw(ev) { this.drop(ev); for (const p of ev.members) if (p.ev === ev) p.ev = null; if (ev.shown) { this.info(`geri çekildi: ${ev.id}`); this.notify("cancel", { id: ev.id }); this.single(ev); } }

  /* [bütün istasyonların uzaklığı, yakından uzağa sıraları] */
  around(s) {
    if (s.near) return s.near;
    const d = Float64Array.from(this.assoc.keys, (_, i) => dist(s.lat, s.lon, this.assoc.slat[i], this.assoc.slon[i]));
    return s.near = [d, Array.from(d.keys()).sort((a, b) => d[a] - d[b])];
  }

  /* Dalgası bu depremin kayıtlarına karışabilecek, daha büyük ya da daha iyi kanıtlı depremler: `before` saniye öncesinden `after` saniye sonrasına */
  rivals(ev, before, after) { return this.events.filter(e => { const dt = e.sol.t0 - ev.sol.t0, m = magOf(e)[0]; return e !== ev && dt > -before && dt < after && m !== null && (m > (magOf(ev)[0] ?? 3.5) || e.q > ev.q); }); }
  arrival(e, i, col) { return e.sol.t0 + lookup(this.tab, this.around(e.sol)[0][i], e.sol.depth, col); }

  /* Her istasyonda büyüklük ve en büyük yer hareketi; S gelmeden P'den erken tahmin. Tavana vuran kayıt alt sınırdır (low). → bir istasyonun ölçümü tamamlandıysa true */
  measure(ev) {
    const s = ev.sol, first = !ev.ml, m = first ? 3.5 : ev.ml[0], hp = magnitude.corner(m), picked = new Map(ev.members.map(p => [`${p.key}|${p.ph}`, p.t])), [dists, order] = this.around(s);
    const far = Math.max(magnitude.reach(m), quantile(ev.members.filter(p => !p.ph).map(p => dists[this.assoc.idx.get(p.key)]), 0.75) || 0), rivals = this.rivals(ev, 300, 300);        // yakında istasyon yoksa ya da hepsi kesikse depremi duyan uzaktakiler ölçülür
    let fresh = false;
    for (const i of order) {
      const d = dists[i], key = this.assoc.keys[i], kind = this.kind[key];
      if (d > far) break;
      const old = ev.sta.get(key), ends = this.waves.ends(key, kind);
      if (this.inv[key].timing || !ends.some(e => e)) continue;                 // genliğine güvenilmeyen istasyon
      const tp = picked.get(`${key}|0`) ?? s.t0 + lookup(this.tab, d, s.depth, P), ts = picked.get(`${key}|1`) ?? s.t0 + lookup(this.tab, d, s.depth, SG), own = ts + 8 + 0.1 * d, r = Math.hypot(d, s.depth);
      /* Öteki depremlerin dalgası burada bu depremi hangi büyüklükte gösterirdi ve ne zaman varıyor: ölçülen değeri verebilecek olan varınca pencere kapanır */
      const guests = rivals.map(e => [magOf(e)[0] + magnitude.ml(1, r) - magnitude.ml(1, Math.hypot(this.around(e.sol)[0][i], e.sol.depth)), Math.min(...[P, SG].map(c => this.arrival(e, i, c)).filter(t => t > tp + 1)) - 1]), shut = raw => Math.min(own, ...guests.filter(([m]) => m > raw - 0.5).map(g => g[1]));
      if ((old?.final || old?.lost) && Math.abs(old.d - d) < 3 + 0.05 * d && old.hp === hp && old.cut === shut(old.raw) < own && ends.filter(e => e >= old.stop).length <= old.n) continue;     // arşivde yataylar düşeyden sonra gelebilir: o zaman yeniden ölçülür
      const flat = ends.slice(1).filter(e => e > tp - 10), end = flat.length ? Math.min(...flat) : ends[0], town = !this.assoc.sensitive[i], [fix, err] = magnitude.site(this.sites[key]?.ml, town);
      const gauge = (kind, end, stop) => {
        const rec = { d, final: end >= stop, hp, stage: "S", ml: null, stop, cut: stop < own, n: ends.filter(e => e >= stop).length, town, err: Math.hypot(err, 0.0008 * r) }, until = Math.min(end, stop), secs = Math.min(ends[0], ts - 0.5, stop) - tp, ip = 2000;
        if (until < ts + 3 && (secs < 2 || !picked.has(`${key}|0`))) return null;
        const [x, ok] = this.waves.window(key, tp - 20, Math.max(until, tp + 2.5), kind);
        if (!ok[0]) return null;
        if (until < ts + 3) { rec.stage = "P"; const m = magnitude.pMl(x[0], kind, ip, secs, hp, r); rec.ml = m && m + fix; return rec; }
        const a = Math.max(ip, Math.trunc((ts - tp + 19) * 100)), b = Math.trunc((until - tp + 20) * 100), [amp, clear] = magnitude.waAmplitude(x, kind, ip, a, b, hp, ok), ml = magnitude.ml(amp, r) + fix;
        if (clear > magnitude.SNR) { rec.ml = ml; if (ok[1] && ok[2]) this.motion(rec, x, kind, ip, a, b); }
        else rec.cap = ml;                                                      // S seçilmiyor: deprem en çok bu büyüklükte olabilir
        return rec;
      };
      let rec = gauge(kind, end, own);
      if (!rec) continue;
      const raw = rec.ml ?? rec.cap ?? -Infinity, stop = shut(raw), pol = old?.pol;
      if (stop < own) rec = gauge(kind, end, stop) ?? { d, hp, stage: "", ml: null, stop, cut: true, n: 3, lost: true };                         // S'si başka bir depremin dalgası altında
      if (rec.ml !== null && this.clipped(key, tp, Math.max(Math.min(end, stop), tp + 2), kind)) {
        const strong = kind === "vel" && "acc" in this.inv[key] ? Math.min(...this.waves.ends(key, "acc")) : 0, other = strong >= ts + 3 && gauge("acc", strong, stop), { final, stage, ml, n, cut } = rec;
        rec = other?.ml > ml - 0.3 ? other : { d, final, hp, stage, ml, stop, cut, n, town, err: rec.err, low: true };     // kesik kayıttan az gösteren ivmeölçer bozuktur
      }
      ev.sta.set(key, Object.assign(rec, { raw }, pol !== undefined && { pol }));
      fresh ||= rec.final || !!rec.lost;
    }
    const { ml, early } = magnitude.overall([...ev.sta.values()]);
    if (ml) { Object.assign(ev, { ml, early }); this.measureDuration(ev); }
    if (first && ev.ml && magnitude.corner(ev.ml[0]) !== hp) return this.measure(ev) || fresh;                                   // büyüklük bilinmeden seçilen süzgeç yanlış çıktı: yayından önce doğrusuyla ölç
    return fresh;
  }

  /* En büyük yatay ivme (cm/s²), hız (cm/s) ve aletsel şiddet */
  motion(rec, x, kind, ip, a, b) {
    const y = x.map(c => magnitude.highpass(c, 0.1)), slope = c => c.map((v, i) => i ? (v - c[i - 1]) * 100 : 0), area = c => { let s = 0; return c.map(v => (s += v) * 0.01); };
    const [v, acc] = kind === "vel" ? [y, y.map(slope)] : [y.map(area), y], s0 = Math.max(ip, a - 300), top = c => Math.max(absmax(c[1], s0, b), absmax(c[2], s0, b)) * 100;
    rec.pga = top(acc); rec.pgv = top(v); rec.mmi = intensity.fromMotion(rec.pga, rec.pgv);
  }

  /* Kesilmemiş S penceresinden gerçek sarsıntı süresi (Arias D5-95, yol düzeltmeli). Yalnız kesilmemiş, temiz istasyonlardan ölçülür */
  measureDuration(ev) {
    const s = ev.sol, mag = magOf(ev)[0];
    if (mag === null) return;
    const picked = new Map(ev.members.map(p => [`${p.key}|${p.ph}`, p.t])), rivals = this.rivals(ev, 60, 240), rows = [];
    const cand = [...ev.sta.entries()].filter(([, m]) => !m.stray && !m.low && m.stage === "S" && m.ml !== null).sort((a, b) => a[1].d - b[1].d);
    for (const [key, m] of cand) {
      if (rows.length >= 10) break;
      const idx = this.assoc.idx.get(key), kind = this.kind[key];
      if (!kind) continue;
      const ends = this.waves.ends(key, kind);
      const flat = ends.slice(1).filter(e => e > s.t0 - 15), end = flat.length === 2 ? Math.min(...flat) : ends[0];
      if (!end) continue;
      const tp = picked.get(`${key}|0`) ?? s.t0 + lookup(this.tab, m.d, s.depth, P), ts = picked.get(`${key}|1`) ?? s.t0 + lookup(this.tab, m.d, s.depth, SG);
      const tailEnd = ts + magnitude.durationTail(mag, m.d);
      const cut = idx == null ? tailEnd : Math.min(tailEnd, ...rivals.map(e => this.arrival(e, idx, P) - 1).filter(t => t > ts + 4));
      const a = tp - 12, b = Math.min(end, cut);
      if (b < ts + 4) continue;
      const [x, ok] = this.waves.window(key, a, b, kind, 20);
      if (!ok[0] && !(ok[1] && ok[2])) continue;
      const got = magnitude.stationDuration([ok[0] ? x[0] : null, ok[1] ? x[1] : null, ok[2] ? x[2] : null], 20, kind, a, tp, ts, m.d, s.depth, mag, s.t0);
      if (got) rows.push(got);
    }
    const dur = magnitude.combineDurations(rows);
    if (dur != null) ev.dur = dur;
  }

  /* rows: [azimut, çıkış açısı, yön, yanlış okunma olasılığı, uzaklık]. Uzak istasyonların Pn ışınları benzer açıyla çıkar, dalga biçimi yoksa fay düzlemini bağlamaz.
     300 km'den yakında okunan P, kabuktan gelen Pg de olabilir: çözüme onun çıkış açısı da verilir */
  focal(rows, depth, wave = null) { return wave || rows.filter(r => r[2] && r[4] < 150).length >= mechanism.MIN_POL / 2 ? mechanism.firstMotion(rows.map(r => [...r, r[4] < 300 ? takeoff(this.tab, r[4], depth, PG) : r[1]]), wave) : null; }

  /* Sıradaki P'nin ilk hareketini okur: adım başına bir okuma (yaklaşık 40 ms), çözüm hiç beklemez. → okudu mu */
  hear() {
    const [[k, p] = []] = this.unread;
    if (!k) return false;
    this.unread.delete(k);
    const [[x], [ok]] = this.waves.window(p.key, p.t - LEAD, p.t + TAIL);
    this.polar.set(k, ok ? this.picker.polar.read(x, 100 * LEAD) : [0, 0.5]);
    return true;
  }
  /* İlk hareket yönleri (varsa dalga biçimleriyle birlikte) ile fay düzlemi. Yeri bilinen depremde aranarak bulunan P'lerin (fill) yönü de okunur: çözümün doğruluğunu yön sayısı belirler */
  firstMotion(ev) {
    const rows = [], s = ev.sol, first = ev.members.flatMap((p, i) => p.ph ? [] : [{ p, d: s.dist[i], az: s.az[i], ih: s.toff[i] }]), had = new Set(first.map(r => r.p.key));
    if (first.length >= 5) for (const [key, { got: [t] }] of ev.reads) if (t && !had.has(key)) { const i = this.assoc.idx.get(key), d = this.around(s)[0][i]; first.push({ p: { key, t }, d, az: azimuth(s.lat, s.lon, this.inv[key].lat, this.inv[key].lon), ih: takeoff(this.tab, d, s.depth, P) }); }
    ev.unread = false;
    first.forEach(({ p, d, az, ih }) => {
      if (d >= 400 || this.kind[p.key] !== "vel") return;
      const k = `${p.key}|${p.t.toFixed(2)}`;
      if (!this.polar.has(k)) {
        if (this.waves.ends(p.key)[0] >= p.t + TAIL && this.waves.holds(p.key, "vel", 0, p.t - LEAD, p.t + TAIL)) { this.unread.set(k, p); ev.unread = true; }
        return;
      }
      const [pol, doubt] = this.polar.get(k);
      if (!ev.sta.has(p.key)) ev.sta.set(p.key, { d, final: false, hp: 0, stage: "", ml: null });
      ev.sta.get(p.key).pol = pol * (1 - doubt);
      rows.push([az, ih, pol, doubt, d]);
    });
    const id = JSON.stringify([ev.wave?.n, rows.map(r => r.map(v => round(v, 2)))]);              // değişmeyen veriyle arama yinelenmez
    if (id === ev.rows) return;
    ev.rows = id;
    ev.fm = this.focal(rows, ev.sol.depth, ev.wave?.fit);
    if (ev.fm && ev.wave) ev.fm.waves = ev.wave.n;
  }

  /* Yeterli uzun periyot verisi birikince moment tensörü; yeni istasyon ya da bileşen geldikçe yinelenir. Hesap `slice` ile dilim dilim ilerler */
  moment(ev) {
    const s = ev.sol, mag = Math.max(ev.ml ? ev.ml[0] : 0, ev.mt?.mw > moment.GREAT ? ev.mt.mw : 0);         // kesik kayıtlarla ML düşük kalmış olabilir
    if (mag < MT_MIN || this.task) return;
    const far = moment.BANDS.find(b => mag < b[0])[4], [d, order] = this.around(s), ready = [], rivals = this.rivals(ev, 1200, 600).filter(e => magOf(e)[0] > mag);
    let age = 0, size = 0;
    for (const i of order) {
      if (d[i] >= far) break;
      const key = this.assoc.keys[i], ends = this.waves.ends(key), done = e => e - s.t0 > d[i] / 2.6 + 15;
      if (this.inv[key].timing || this.blind.has(key) || !((this.inv[key].vel?.T0 ?? 0) >= 10) || !ends[0] || !done(ends[0]) || rivals.some(e => this.arrival(e, i, P) < s.t0 + d[i] / 2.3 + 25 && e.sol.t0 + this.around(e.sol)[0][i] / 2.3 + 60 > s.t0 + d[i] / 8 - 20)) continue;
      ready.push([d[i], key]); size += ends.filter(done).length; age = Math.max(age, ends[0] - s.t0);
    }
    if (ready.length < 3 || !(size >= ev.mtN * 1.25 + 1 || age > ev.mtAt * 1.4) || ev.mtN && ev.mtAt > 330 && size < ev.mtN + 5) return;
    ev.mtAt = age; ev.mtN = size;
    this.task = { ev, work: this.invert(s, mag, ready) };
  }
  *invert(s, mag, ready) {
    const recs = [];
    for (const [d, key] of ready) {
      const sta = this.inv[key], stop = Math.min(...this.waves.ends(key).filter(e => e - s.t0 > d / 2.6 + 15), s.t0 + 540);            // yataylar önceki depremden kalmış olabilir
      if (this.clipped(key, s.t0, stop)) continue;
      const [x, ok] = this.waves.window(key, s.t0 - moment.PRE, stop, "vel", 1);
      if (ok[0]) {
        const a = (azimuth(sta.lat, sta.lon, s.lat, s.lon) + 180) * RAD, h = ok[1] && ok[2], [z, n, e] = x.map(c => Float64Array.from(c));
        recs.push({ key, dist: d, az: azimuth(s.lat, s.lon, sta.lat, sta.lon), x: [z, n.map((v, i) => v * Math.cos(a) + e[i] * Math.sin(a)), n.map((v, i) => e[i] * Math.cos(a) - v * Math.sin(a))], ok: [true, h, h], T0: sta.vel.T0, end: stop - s.t0 });
      }
      yield;
    }
    return yield* moment.invert(recs, s.depth, mag, s.zerr);
  }
  slice() {
    const { ev, work } = this.task;
    let got;
    try { got = work.next(); } catch (e) { this.warn(`${ev.id} moment tensörü: ${e.stack}`); got = { done: true, value: {} }; }
    if (!got.done) return;
    this.task = null;
    if (!this.events.includes(ev)) return;                                      // hesap sürerken geri çekildi
    const { mt, wave } = got.value, mag = ev.ml ? ev.ml[0] : 0;
    if (wave) { ev.wave = wave; ev.rows = ""; ev.checked = 0; this.firstMotion(ev); }
    if (!mt || mt.quality === "D" || mag < 4.5 && mt.quality === "C" && mt.used.length < 5) return;           // küçük depremde az istasyonlu kaba çözüm güvenilmez
    const off = mt.mw - mag;
    if (Math.abs(off) > (mag < 4.5 ? 0.6 : 0.8) && !(off > 0 && mag > 4.5 && ev.early)) return;               // Mw'yi gürültü ya da başka bir depremin dalgası şişirmiş; ML henüz alt sınırsa Mw büyük olabilir
    if (!ev.mt || mt.quality <= ev.mt.quality || mt.used.length >= 1.5 * ev.mt.used.length) {
      ev.mt = mt;
      if (mt.quality < "C") ev.wave = null;
      this.assign(ev, this.assoc.solve(ev.members, [ev.sol.lat, ev.sol.lon], null, this.sound(ev)), ev.members);               // konum, moment tensörünün derinliğiyle yenilenir
      this.info(`${ev.id} moment tensörü: Mw ${mt.mw.toFixed(1)}, ${mt.quality}, uyum %${mt.vr.toFixed(0)}, ${mt.used.length} istasyon`);
    }
  }

  /* ---- arşiv istekleri ---- */

  /* Sırayı beklemeden taranacak arşiv istasyonları, yakından uzağa: yeni bir depremin ya da sahipsiz, belirgin bir P'nin çevresinde olup dalganın varmış olması gerektiği hâlde kaydı alınmamış olanlar.
     end: arşivin güncel ucu */
  nearby(src, end) {
    const out = new Map(), seek = (s, most, reach, arrival) => {
      const [d, order] = this.around(s);
      for (const i of order) {
        const key = this.assoc.keys[i], sta = this.inv[key], t = arrival(d[i]);
        if (d[i] > reach || !most || t > end) break;
        if (sta.src !== src || "live" in sta || !this.assoc.sensitive[i] || d[i] < 1) continue;
        most--;
        if (this.end(key) < t && !(out.get(key) < d[i])) out.set(key, d[i]);
      }
    };
    for (const { sol: s } of this.events) if (end - s.t0 < 200) seek(s, 8, 150, d => s.t0 + lookup(this.tab, d, s.depth, P) + 5);
    for (const p of this.pool()) if (!p.ev && !p.ph && p.prob >= 0.5 && p.snr >= SNR3 && end - p.t < 120 && !this.busy(p)) seek(this.at[p.key] ??= { lat: this.inv[p.key].lat, lon: this.inv[p.key].lon }, 6, 120, d => p.t + d / 5.5 + 4);
    return [...out].sort((a, b) => a[1] - b[1]).map(v => v[0]);
  }

  /* Bu deprem ya da şüpheli için arşivden kayıt istensin mi? */
  asks() { return true; }
  /* Etkin depremler, sonra şüpheliler için arşivden istenecek istasyonlar: [anahtarlar, başlangıç, bitiş] ya da null */
  wanted(src, now, lag = config.lag, n = 4) {
    for (const ev of this.events.filter(e => this.asks(e)).sort((a, b) => (magOf(b)[0] ?? 0) - (magOf(a)[0] ?? 0))) {
      const mag = magOf(ev)[0] ?? 3, s = ev.sol, [, radius, most] = [[3, 120, 12], [4, 200, 20], [5, 300, 32], [11, 500, 48]].find(v => mag < v[0]), [d, order] = this.around(s);
      const first = ev.members.filter(p => !p.ph).sort((a, b) => a.t - b.t).slice(0, n).map(p => p.key);       // konum yanlışsa bunların S'si düzeltir
      const keys = [...new Set([...first, ...order.filter(i => d[i] < radius).map(i => this.assoc.keys[i])])].filter(k => this.inv[k].src === src && !("live" in this.inv[k])).slice(0, most).filter(k => !ev.asked.has(k)).slice(0, n);
      if (!keys.length) continue;
      const far = Math.max(...keys.map(k => d[this.assoc.idx.get(k)]));
      if (now > s.t0 + (mag >= MT_MIN ? far / 2.3 + 45 : lookup(this.tab, far, s.depth, SG) + 12 + 0.1 * far) + lag) { keys.forEach(k => ev.asked.add(k)); return [keys, s.t0 - moment.PRE, now - lag]; }        // küçükte `measure`ın S penceresi yeter
    }
    if (now - (this.asked[src] ?? 0) > 20) for (const { sol, keys } of this.doubts.filter(d => this.asks(d)).sort((a, b) => b.q - a.q)) {                    // şüpheliler taramayı aç bırakmasın
      const ask = [...keys].filter(k => this.inv[k].src === src).sort();
      if (ask.length && now > sol.t0 + 40 + lag) { ask.forEach(k => keys.delete(k)); this.asked[src] = now; return [ask, sol.t0 - 15, Math.min(now - lag, sol.t0 + 60)]; }
    }
    return null;
  }

  /* ---- yayın ---- */

  /* Depreme kimlik verir; motor yeniden başlayınca kayıtlı deprem eski kimliğiyle sürer. İlk konum yanlışsa kayıtlı deprem ancak konum düzelince tanınır: o zaman yeni kayıt silinir */
  name(ev) {
    if (ev.floor) return;                                                       // kayıtlı bir depremi sürdürüyor
    const { t0, lat, lon } = ev.sol, old = this.known(t0, lat, lon, ev.id ? this.named : new Set(this.events.flatMap(e => [e.id, e.mate])));
    if (ev.id && !old) return;
    if (ev.shown) { this.notify("cancel", { id: ev.id }); ev.shown = null; ev.drawn = 0; }
    [ev.id, ev.floor, ev.mate = ev.mate] = old ?? [this.label(t0, ev), 0];
    this.named.add(ev.id);
  }
  label(t0, ev) { let id = stamp(t0).replace(/\D/g, "").slice(0, 14); while (this.events.some(e => e !== ev && (e.id === id || e.mate === id)) || ev.twin && ev.id === id) id += "b"; return id; }

  /* Aynı yerde saniyeler sonra ikinci bir deprem varsa kendi kimliğiyle ayrı listelenir. Kırılma süresinin iki katından kısa gecikme, tek bir depremin kendi iniş çıkışıdır */
  pair(ev, plots) {
    const found = echo(plots, (ev.mate ? 2 : 2.6) * 10 ** (0.5 * ((magOf(ev)[0] ?? 3) - 5)));                   // ilan edilmiş ikiz, büyüklük biraz artınca kaybolmaz
    if (!found) return;
    const t = ev.sol.t0 + found.lag, apart = this.events.some(e => e !== ev && Math.abs(e.sol.t0 - t) < 1.5 && dist(e.sol.lat, e.sol.lon, ev.sol.lat, ev.sol.lon) < 50);        // ikincisi zaten ayrı çözülmüş
    if (!apart && found.top > (ev.mate ? WEAK : SURE)) { ev.twin = found; this.named.add(ev.mate ??= this.label(ev.sol.t0 + found.lag, ev)); }
    else this.single(ev);
  }
  single(ev) { if (ev.mate) { this.notify("cancel", { id: ev.mate }); ev.twin = ev.mate = null; ev.shown &&= " "; } }
  /* Yayımlanan görünümler: deprem ve varsa ikizi. Kayıttaki en büyük genlik büyüğündür; küçüğün büyüklüğü genlik payından çıkar */
  views(ev, status) {
    const e = this.view(ev, status);
    if (!ev.twin) return [e];
    const { lag, share, late } = ev.twin, less = round(e.mag + Math.log10(share), 1), first = { ...e, twin: ev.mate, ...late && { mag: less, intensity: this.shaking(ev.sol, less) } };
    return [first, { ...first, id: ev.mate, twin: ev.id, t0: round(e.t0 + lag, 2), mag: late ? e.mag : less, stations: [], history: [], mech: [], intensity: this.shaking(ev.sol, late ? e.mag : less) }];
  }

  briefOf(ev, fallbackId) {
    const rows = new Map();
    for (const p of ev.members) {
      const r = rows.get(p.key) ?? { key: p.key, lat: this.inv[p.key].lat, lon: this.inv[p.key].lon };
      r[p.ph ? "s" : "p"] = p.t;
      rows.set(p.key, r);
    }
    return { id: ev.id ?? fallbackId, t0: ev.sol.t0, lat: ev.sol.lat, lon: ev.sol.lon, depth: ev.sol.depth, nsta: rows.size, npick: ev.members.length, status: ev.early ? "ilk" : "otomatik", twin: ev.mate ?? null, stations: [...rows.values()] };
  }
  /* Aynı depremin erken/seyrek kopyası başka bir etkin olay olarak kalmışsa geri çeker; kendisi zaten daha iyi bir olayın kopyasıysa false döner */
  dedupe(ev) {
    const cur = this.briefOf(ev, "__cur__");
    for (const other of [...this.events]) {
      if (other === ev || !this.events.includes(other)) continue;
      const ov = this.briefOf(other, "__other__");
      if (superseded(cur, ov, this.tab)) { this.withdraw(ev); return false; }
      if (superseded(ov, cur, this.tab)) this.withdraw(other);
    }
    return true;
  }

  publish(ev, now) {
    const s = ev.sol, [mag, kind] = magOf(ev), [a, b, c, d] = config.region;
    if (mag === null || !ev.shown && (!(a <= s.lat && s.lat <= b && c <= s.lon && s.lon <= d) || !this.felt(ev))) return;            // yayımlanmış depremin yeri bölgeden taşsa da güncellemesi sürer
    if (!this.dedupe(ev)) return;
    this.name(ev);
    if (ev.members.length < ev.floor) return;
    if (now - ev.drawn > (now - ev.born < 180 ? 12 : 90)) { ev.drawn = now; this.measureDuration(ev); const data = this.snapshot(ev); if (data) { this.pair(ev, data.filter(w => ev.members.some(p => !p.ph && p.key === w.key))); this.notify("waves", { id: ev.id, data }); } }
    const shown = JSON.stringify([round(s.lat, 2), round(s.lon, 2), round(s.depth), round(mag, 1), kind, ev.dur ?? null, ev.members.length, [...ev.sta.values()].reduce((n, r) => n + (r.ml !== null) + ("pga" in r), 0), [ev.mt, ev.fm].map(m => m && m.quality < "D" && [m.quality, ...ints(m.plane1)]), ev.twin && [round(ev.twin.lag, 1), round(Math.log10(ev.twin.share), 1), ev.twin.late]]);
    if (shown === ev.shown) return;
    ev.shown = shown;
    if (!ev.first) {
      ev.first = { delay: round(now - s.t0, 1), lat: round(s.lat, 3), lon: round(s.lon, 3), mag: round(mag, 1), nsta: keysOf(ev.members).size };
      this.info(`yeni deprem ${ev.id}: ${mag.toFixed(1)}, ${s.lat.toFixed(2)} K ${s.lon.toFixed(2)} D, ${(now - s.t0).toFixed(0)} s sonra`);
    }
    const h = ev.history.at(-1);
    if (!h || dist(h.lat, h.lon, s.lat, s.lon) > 1 || Math.abs(h.mag - mag) >= 0.1 || h.type !== kind) ev.history.push({ t: round(now, 1), lat: round(s.lat, 3), lon: round(s.lon, 3), z: round(s.depth, 1), mag: round(mag, 2), type: kind, n: ev.members.length });
    for (const e of this.views(ev)) this.notify("event", e);
  }

  /* Depremin JSON'a yazılabilir tam görünümü */
  view(ev, status = null) {
    const s = ev.sol, [mag, kind, err, nmag] = magOf(ev), rows = new Map(), row = (key, d) => { if (!rows.has(key)) rows.set(key, { key, d: round(d, 1) }); return rows.get(key); };
    ev.members.forEach((p, i) => { const c = "ps"[p.ph]; Object.assign(row(p.key, s.dist[i]), { az: round(s.az[i]), [c]: round(p.t, 2), [c + "res"]: round(s.res[i], 2), [c + "prob"]: round(p.prob, 2) }); });
    for (const [k, m] of ev.sta) {
      const own = m.stage !== "P" && !m.low || ev.early ? m.ml : null;          // S ölçülünce P'den yapılan ilk kestirimlerin ve kesik kayıtların değeri kalmaz
      if (!m.stray && (rows.has(k) || own !== null)) { const r = row(k, m.d); for (const [c, v] of Object.entries({ ml: own, pga: m.pga, pgv: m.pgv, mmi: m.mmi, pol: m.pol })) if (v != null) r[c] = round(v, 3); }
    }
    for (const r of rows.values()) { r.lat = this.inv[r.key].lat; r.lon = this.inv[r.key].lon; }
    const out = { id: ev.id, t0: round(s.t0, 2), lat: round(s.lat, 4), lon: round(s.lon, 4), depth: round(s.depth, 1), fixed: s.fixed, zerr: round(s.zerr, 1), smaj: round(s.smaj, 1), smin: round(s.smin, 1), saz: round(s.saz), gap: round(s.gap), dmin: round(s.dmin, 1), rms: round(s.rms, 2),
      nsta: keysOf(ev.members).size, npick: ev.members.length, mag: round(mag, 1), magtype: kind, magerr: round(err, 2), nmag, status: status ?? (ev.early ? "ilk" : "otomatik"), born: round(ev.born, 1), updated: round(this.clock(), 1),
      rev: REV, first: ev.first, history: ev.history, stations: [...rows.values()].sort((a, b) => a.d - b.d), place: this.places.describe(s.lat, s.lon) };
    if (ev.dur != null) out.dur = round(ev.dur, 1);
    if (ev.ml) out.ml = { value: round(ev.ml[0], 2), err: round(ev.ml[1], 2), n: ev.ml[2] };
    out.intensity = this.shaking(s, mag);
    out.mech = [ev.mt && this.mtView(ev.mt), ev.fm && this.fmView(ev.fm)].filter(m => m);
    return out;
  }

  /* Saklanan depremi (view) bugünkü modelle yeniden yerine koyar, ilk hareketlerden fay düzlemini yeniden hesaplar. Okumalar, ölçülen büyüklükler ve nitelikli moment tensörü aynı kalır. → null: yeri belirlenemiyor
     shortcut: azalım ya da istasyonların büyüklük düzeltmesi değişirse eski ölçümler buraya eklenecek bir dönüşüm ister (öncekinin dönüşümü 5b2d407'de) */
  revise(e) {
    const rows = e.stations.filter(r => this.assoc.idx.has(r.key)), picks = rows.flatMap(r => [0, 1].filter(ph => r["ps"[ph]]).map(ph => ({ key: r.key, ph, t: r["ps"[ph]], prob: r["ps"[ph] + "prob"] ?? 0.5, snr: 0 })));
    if (keysOf(picks).size < 3 || e.twin) return { ...e, rev: REV };
    const tensors = e.mech.filter(m => m.kind === "mt" && (m.quality < "C" || (e.ml?.value ?? 0) >= 4.5)), sol = this.assoc.solve(picks, [e.lat, e.lon], null, tensors.find(m => m.quality < "C")), ev = { ...makeEvent(sol, picks, 0, e.born), id: e.id, first: e.first, history: e.history, early: e.magtype === "MLp" };
    if (picks.length < 12 && sol.smaj > VAGUE) return null;
    for (const r of rows) ev.sta.set(r.key, { ...r, d: this.assoc.gap(sol, this.assoc.idx.get(r.key)), ml: r.ml ?? null });
    const ml = e.ml ?? { value: e.mag, err: e.magerr, n: e.nmag }, last = e.history?.at(-1)?.mag, guess = e.magtype !== "Mw" && ml.value - last > 1;           // P'den kestirimler bir ara ölçüm gibi saklanmıştı
    ev.ml = [guess ? last : ml.value, ml.err, ml.n];
    ev.fm = this.focal(rows.filter(r => r.p && r.pol).map(r => { const i = this.assoc.idx.get(r.key), d = this.assoc.gap(sol, i); return [azimuth(sol.lat, sol.lon, r.lat, r.lon), takeoff(this.tab, d, sol.depth, P), Math.sign(r.pol), Math.abs(r.pol) < 1 ? 1 - Math.abs(r.pol) : 0.2, d]; }), sol.depth);            // eski okumaların güveni saklanmamış
    const out = this.view(ev, e.status);
    if (e.dur != null) out.dur = e.dur;
    out.mech.unshift(...tensors);
    if (!guess) for (const k of ["mag", "magtype", "magerr", "nmag", "ml"]) out[k] = e[k];
    return { ...out, intensity: this.shaking(sol, out.mag) };
  }

  /* Çizim için en yakın istasyonların 20 Hz kayıtları (bileşenler kendi en büyük genliğine göre −999…999). Tamamlanan kayıt yeniden okunmaz; değişen yoksa null.
     Okunmamış P ve S `fill`den istenir. Depremin hiç görünmediği istasyon, görenler yeterliyse çizilmez */
  snapshot(ev, most = 24) {
    const s = ev.sol, m = magOf(ev)[0] ?? 0, tail = Math.min(180, Math.max(35, Math.round(25 + 12 * 10 ** (0.45 * Math.max(0, m - 4.2))))), picked = new Map(ev.members.map(p => [`${p.key}|${p.ph}`, round(p.t, 2)])), [dists, order] = this.around(s), out = [], sos = butter(2, m < 4.5 ? 0.7 : 0.1, 20);
    let changed = false, tried = 0;
    const seen = new Set(ev.members.map(p => p.key)), quiet = k => { const r = ev.reads.get(k); return !seen.has(k) && r && !r.got[0] && !r.got[1]; }, enough = order.filter(i => ev.plots.has(this.assoc.keys[i]) && !quiet(this.assoc.keys[i])).length >= 4;
    for (const i of order) {
      const d = dists[i], key = this.assoc.keys[i], kind = this.kind[key], a = s.t0 - 5, b = Math.min(this.waves.ends(key, kind)[0] ?? 0, s.t0 + d / 3 + tail), old = ev.plots.get(key);
      if (out.length >= most || tried >= 1.5 * most || d > 600) break;
      const have = this.waves.ends(key, kind).filter(e => e >= b - 1).length, id = [Math.round(a), Math.round(b), have].join();
      if (b - a >= 15 + d / 8 && old?.id !== id) {
        const [x, ok] = this.waves.window(key, a, b, kind, 20);
        if (ok[0] && !(old && old.ok > ok.filter(v => v).length)) {
          const y = x.map(c => sosfilt(sos, c.map(v => v - c[0]))), top = y.map(c => absmax(c));
          ev.plots.set(key, { id, ok: ok.filter(v => v).length, plot: { key, d: round(d, 1), t: round(a, 2), sps: 20, kind, p: null, s: null, peak: top.map((v, c) => ok[c] ? +v.toPrecision(3) : null), x: y.map((c, k) => ok[k] ? Int16Array.from(c, v => Math.round(v / (top[k] + 1e-30) * 999)) : null) } });
          changed = true;
        }
      }
      const plot = ev.plots.get(key)?.plot;
      if (!plot) continue;
      tried++;
      const times = this.expect(s, i), read = ev.reads.get(key), known = read && Math.max(...times.map((t, k) => Math.abs(t - read.times[k]))) < 0.5 && read.have === have;
      if (!known && !(picked.has(`${key}|0`) && picked.has(`${key}|1`)) && this.end(key) >= times[1] + 12) this.gaps.set(`${ev.id}|${key}`, { ev, key, times, have });
      const [p, q] = [0, 1].map(ph => picked.get(`${key}|${ph}`) ?? (read?.got[ph] ? round(read.got[ph], 2) : null)), off = enough && quiet(key);
      changed ||= plot.p !== p || plot.s !== q || !!ev.plots.get(key).off !== !!off;
      ev.plots.get(key).off = off;
      if (off) { Object.assign(plot, { p, s: q }); continue; }
      out.push({ ...Object.assign(plot, { p, s: q, d: round(d, 1) }), x: plot.x.map(c => c && Array.from(c)) });
    }
    return changed ? out : null;
  }

  /* İstasyonun son verisinin zamanı (veri yoksa 0) */
  last(key) { return Math.max(this.waves.ends(key, "vel")[0] ?? 0, this.waves.ends(key, "acc")[0] ?? 0); }

  /* Canlı izleme için istasyonun son dakikaları (düşey, 10 Hz) */
  trace(key, seconds = 300) {
    const end = key in this.inv ? this.last(key) : 0;
    if (!end) return null;
    const kind = this.waves.ends(key, "vel")[0] ? "vel" : "acc", c = this.waves.ring(key, kind, 0), from = Math.max(end - seconds, c ? c.have[0][0] / c.sps : 0), [x, ok] = this.waves.window(key, from, end, kind, 20);
    if (!ok[0]) return null;
    const y = sosfilt(butter(2, 0.7, 20), x[0].map(v => v - x[0][0])).filter((_, i) => i % 2 === 0), top = absmax(y, 20);
    return { key, t: from, sps: 10, kind, peak: top, x: ints(y.map(v => Math.max(-1, Math.min(1, v / (top + 1e-30))) * 999)) };
  }

  shaking(s, mag) {
    const top = intensity.predict(mag, Math.max(s.depth, 2)), towns = this.places.around(s.lat, s.lon, 300).map(t => ({ ...t, i: round(intensity.predict(mag, Math.hypot(t.d, s.depth)), 1) }));
    const radii = Object.fromEntries([3, 4, 5, 6, 7, 8, 9].map(lv => [lv, intensity.radius(mag, s.depth, lv - 0.5)]).filter(([, r]) => r >= 1).map(([lv, r]) => [lv, round(r)]));
    return { max: round(top, 1), roman: intensity.roman(top), radii, towns: towns.filter(t => t.i >= 2.5).sort((a, b) => Math.round(b.i) - Math.round(a.i) || b.pop - a.pop).slice(0, 24) };
  }
  planes(m) {
    const { p, b, t } = mechanism.axes(m.m);
    return { planes: [m.plane1, m.plane2].map(ints), style: mechanism.style(m.m), axes: Object.fromEntries([["P", p], ["B", b], ["T", t]].map(([n, v]) => [n, ints(mechanism.plunge(v))])), quality: m.quality, spread: round(m.spread, 1) };
  }
  mtView(m) {
    const [[xx, xy, xz], [, yy, yz], [, , zz]] = m.m, six = [xx, yy, zz, xy, xz, yz], u = Math.max(...six.map(Math.abs));
    const one = (c, ref) => { const top = Math.max(...ref.map(v => absmax(v))) + 1e-30; return c.map(v => ints(v.map(x => x / top * 100))); };
    return { ...this.planes(m), kind: "mt", m: six.map(v => round(v / u, 4)), scale: u, mw: round(m.mw, 2), depth: m.depth, dc: round(m.dc), vr: round(m.vr), n: m.used.length, shift: m.shift, gap: round(m.gap), curve: m.curve.map(([z, v]) => [z, round(v)]),
      fits: m.fits.map(f => ({ key: f.key, d: round(f.d), az: round(f.az), vr: round(f.vr), lag: f.lag, data: one(f.data, f.data), syn: one(f.syn, f.data) })) };
  }
  fmView(m) { const [[xx, xy, xz], [, yy, yz], [, , zz]] = m.m; return { ...this.planes(m), kind: "fm", m: [xx, yy, zz, xy, xz, yz].map(v => round(v, 4)), n: m.n, waves: m.waves ?? 0, misfit: round(m.misfit, 2) }; }
}

/* a'nın okumalarından kaçı b'nin P, Pg, S, Sg varışıdır (own / n), geriye hangi istasyonlar kalır (rest), kaç istasyonda P'si b'ninki değilken S−P farkı da b'ye uymaz (apart) */
function shared(a, b, tab) {
  const out = { n: 0, own: 0, apart: 0, rest: new Set() };
  for (const r of a.stations ?? []) if (r && r.lat != null) {
    const d = dist(b.lat, b.lon, r.lat, r.lon), at = k => b.t0 + lookup(tab, d, b.depth ?? 10, k), from = (t, phases) => d < 600 && phases.some(k => Math.abs(t - at(k)) < 1.2 + 0.01 * d), taken = [r.p && from(r.p, [P, PG, S, SG]), r.s && from(r.s, [S, SG])];
    [r.p, r.s].forEach((t, k) => { if (!t) return; out.n++; if (taken[k]) out.own++; else out.rest.add(r.key); });
    if (r.p && r.s && !taken[0] && Math.abs(r.s - r.p - at(SG) + at(P)) > 1.5 + 0.01 * d) out.apart++;
  }
  return out;
}
/* Zayıfın okumaları güçlü depremin bağlanmamış dalgalarından mı devşirilmiş? En az yarısı öyleyse, geriye üçten çok istasyon kalmıyor ve kendi S−P farkı tutan iki istasyonu yoksa deprem değildir.
   Güçlü: istasyonu ya da P ve S'si birlikte okunmuş istasyonu (en az iki) çok olan, yahut okumaları zayıfla açıklanamayan */
function borrowed(weak, strong, tab) {
  const pairs = e => (e.stations ?? []).filter(r => r?.p && r.s).length, w = shared(weak, strong, tab);
  if (w.own < 3 || w.own < w.n / 2 || w.rest.size > 3 || w.apart >= 2) return false;
  if ((strong.nsta ?? 0) > (weak.nsta ?? 0) || pairs(strong) >= pairs(weak) + 2) return true;
  const s = shared(strong, weak, tab);
  return s.n >= 6 && s.own < s.n / 3 && w.own >= 0.6 * w.n;
}
/* `weak`, aynı depremin daha zayıf/erken kopyası olup `strong` onun yerini aldı mı?
   Gerçek ikiz depremler (twin) ve yerel S−P kanıtı güçlü ayrı depremler korunur. */
export function superseded(weak, strong, tab) {
  if (!weak || !strong || weak.id === strong.id) return false;
  if (weak.twin || strong.twin === weak.id) return false;
  if (Math.abs(strong.t0 - weak.t0) > 30) return false;
  if (dist(weak.lat, weak.lon, strong.lat, strong.lon) > 320) return false;
  if (borrowed(weak, strong, tab)) return true;
  const wP = (weak.stations ?? []).filter(r => r && r.p != null && r.lat != null && r.lon != null);
  const sP = (strong.stations ?? []).filter(r => r && r.p != null);
  const wn = weak.nsta ?? wP.length, sn = strong.nsta ?? sP.length;
  const decisive = sn >= Math.max(wn * 2, wn + 5) || (weak.status === "ilk" && sn >= wn + 3);
  if (!decisive || wP.length < 2) return false;

  const sByKey = new Map(sP.map(r => [r.key, r.p]));
  let shared = 0, waveP = 0, errSum = 0, contraS = 0;
  for (const r of wP) {
    if (sByKey.has(r.key) && Math.abs(sByKey.get(r.key) - r.p) < 2.5) shared++;
    const d = dist(strong.lat, strong.lon, r.lat, r.lon);
    const predP = strong.t0 + lookup(tab, d, strong.depth ?? 10, P);
    const pErr = Math.abs(r.p - predP);
    if (pErr <= Math.min(3.5, 2.5 + 0.0025 * d)) { waveP++; errSum += pErr; }
    if (r.s != null) {
      const predS = strong.t0 + lookup(tab, d, strong.depth ?? 10, SG);
      if (Math.abs((r.s - r.p) - (predS - predP)) > 5.0 && (r.sres == null || Math.abs(r.sres) < 1.5)) contraS++;
    }
  }
  if (shared >= 2 && shared >= 0.4 * wP.length) return true;
  if (contraS >= 2) return false;
  return wP.length >= 3 && waveP >= 3 && waveP >= 0.75 * wP.length && errSum / waveP <= 2.2;
}

/* P'nin ilk 3 saniyesinin, öncesindeki gürültüye oranı; y: süzülmüş düşey kaydın mutlak değeri */
function snr(y, t) {
  const i = Math.trunc(t * 100), noise = y.subarray(Math.min(100, Math.floor(i / 3)), Math.max(i - 60, 60)).slice(-640);
  return absmax(y, i - 10, i + 300) / (Math.sqrt(noise.reduce((s, v) => s + v * v, 0) / noise.length) + 1e-30);
}
