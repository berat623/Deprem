/* İkinci tarama: arşiv, canlı motorun gerisinden bir kez daha baştan okunur. Saati geri alınmış ikinci bir motor her yirmi dakikaya bütün istasyonların kaydı bir aradayken bakar:
   ilk geçişte kaydı gecikmiş ya da kopmuş olan, motor kapalıyken geçen depremler böyle bulunur. Kaldığı yer saklanır; listedeki depremlere dokunulmaz.
   Her dilim iki turdur. Önce bütün istasyonların düşey kaydı okunur ve hemen bırakılır, yalnız okumalar kalır. Sonra listede olmayan depremlerin ve şüphelilerin çevresinden üç bileşenli kayıt istenir.
   shortcut: arşivi burada olmayan canlı istasyonlar (GEOFON, EarthScope…) ikinci geçişte yoktur. Sınır ötesinde deprem kaçarsa okumaları canlı motordan devralınmalı */
import { Engine, config, magOf } from "./engine.js";
import { dist } from "./geo.js";
import { PRE } from "./moment.js";

const SLICE = 1200, BEHIND = 2700, DEEPEST = 3 * 86400, EDGE = 120, REREAD = 300, BOOT = 300;      // s; bir dilim; canlı motorun en az bu kadar gerisi (oradaki depremler kapanmış, geç kayıtlar arşive girmiş olur); en çok bu kadar geriye gidilir; dilimin sonunda, dalgası sonrakine taşan süre; yeniden başlayınca üst üste okunan süre (yarım kalmış yabancı depremin dalgası); açılışta canlı motora bırakılan süre
const LAG = 900, TAIL = 40, MOST = 15, FULL = 4e6, HEAVY = 36e6, GREAT = 4.5;                 // s, ikinci motorun saatinin veriden ilerisi (depremden sonraki on dakika istenebilsin); s, okunan kayıttan kalan (seçicinin bir penceresi), dilimler de bu kadar üst üste biner; istek başına istasyon; bayt, okunmayı bekleyen kayıt bunu aşınca yeni istek yapılmaz; canlı motorun kayıtları (bayt; sakin zamanda 20–25 milyon) ya da süren depremi bunları aşınca ikinci tarama belleğini boşaltıp bekler
const [SOUTH, NORTH, WEST, EAST] = config.region, listed = s => SOUTH - 0.5 < s.lat && s.lat < NORTH + 0.5 && WEST - 0.5 < s.lon && s.lon < EAST + 0.5;

/* Okuduğu kaydı hemen bırakan motor. old(yer): listedeki aynı deprem ya da null. edge: bundan önceki depremler ve şüpheliler için ikinci tur başladı (s; 0: ilk tur) */
export class Second extends Engine {
  constructor({ old = () => null, ...options }) {
    super(options);
    Object.assign(this, { old, edge: 0, from: 0, others: [], up: new Map(), work: 1, budget: 8e6, active: Infinity });            // from: dilimin başı; others: listenin o sıradaki depremleri; up: istasyon → sağlam kayıt yaptığı aralıklar. Kapanmayı dilimin sonu belirler (Rescan)
    this.waves.seconds = () => 2 * SLICE;                                       // dilimin iki ucundaki depremlerin kaydı bir arada durabilsin
  }
  /* Unutmayı saat değil dilim belirler: arşiv yavaşlayınca okumalar silinmesin. Biten deprem, son dalgası geçene dek durur */
  sweep(now) { const from = this.from - SLICE / 2; super.sweep(now, from); this.events = this.events.filter(e => e.sol.t0 > from); }
  dead(key) { return this.blind.has(key); }                                     // canlı motor bilir: burada bir sensörü tanıyacak kadar kayıt durmaz
  /* Bu dilimin, yeri yayımlanan bölgede olup listede olmayan depremi ya da şüphelisi ikinci turda ele alınır */
  open(s) { return s.t0 >= this.from - EDGE && s.t0 < this.edge && listed(s) && !this.old(s); }
  /* Listedeki depremin dalgası, onu burada gören olmasa da sahiplidir */
  busy(p) { return super.busy(p) || this.others.some(e => this.within(p, e, e.mag)); }
  /* Listedeki ya da yeri belli yabancı depremi baştan ilişkilendirmek boşa uzun sürer (adım başına bir saniye): canlı motor beklemesin */
  rethink(fresh, now) { for (const ev of this.events) if (this.old(ev.sol) || ev.members.length > 20 && !listed(ev.sol)) ev.thought = now; super.rethink(fresh, now); }
  main(key, kind, i) { return kind === this.kind[key] && i === +this.blind.has(key); }
  listen(slot, x, i0, n, sps) {
    super.listen(slot, x, i0, n, sps);
    const [key] = slot, a = i0 / sps, b = (i0 + n) / sps;
    if (!this.main(...slot) || x.subarray(0, n).every(v => v === x[0])) return;
    if (!this.up.has(key)) this.up.set(key, []);
    const list = this.up.get(key), last = list.at(-1);
    if (last && a >= last[0] && a < last[1] + 1) last[1] = Math.max(last[1], b); else if (list.push([a, b]) > 50) list.shift();
  }
  alive(key, t) { return !this.unseen.get(key)?.some(w => Math.abs(w - t) < 15) && !!this.up.get(key)?.some(([a, b]) => a <= t - 2 && t + 3 <= b); }
  since(key, kind, i, end) { return end - TAIL; }
  keeps(o) { return this.open(o.sol); }
  asks(o) { return this.open(o.sol) && (o.members || !this.events.some(e => Math.abs(e.sol.t0 - o.sol.t0) < 20 && dist(e.sol.lat, e.sol.lon, o.sol.lat, o.sol.lon) < 120)); }            // depreme dönüşmüş şüpheli sorulmaz
  wanted(...a) { this.asked = {}; const job = super.wanted(...a); return job && [job[0], job[1], Math.min(job[2], job[1] + PRE + 600)]; }
  suspect(s, members, q) { if (listed(s) && !this.old(s)) super.suspect(s, members, q); }
  /* İlk turda kayıt durmaz: aranacak dalga, ölçülecek genlik yoktur */
  aim(s, ...a) { if (this.open(s)) super.aim(s, ...a); }
  measure(ev) { return this.open(ev.sol) && super.measure(ev); }
  firstMotion(ev) { if (this.open(ev.sol)) super.firstMotion(ev); }
  /* Bütün kaydı gelmiş istasyonlar yeniden ölçülür: aynı dilimde iki deprem varsa yataylar ötekinin kaydıyla önce gelmiş, düşey tek başına ölçülmüş olabilir */
  again(ev) {
    const { t0 } = ev.sol;
    for (const [key, { d }] of ev.sta) if ([0, 1, 2].every(i => this.waves.holds(key, this.kind[key], i, t0, t0 + d / 3 + 10))) { ev.sta.delete(key); ev.plots.delete(key); }
    ev.rows = ""; this.measure(ev); this.firstMotion(ev);
  }
  /* Listedeki ve önceki dilimde kapanmış deprem sınanmaz, yalnız dalgalarına sahip çıkar */
  review(ev, now) { const had = this.old(ev.sol); if (had) ev.ml = [had.mag, 0.1, 1]; else if (ev.sol.t0 >= this.from - EDGE) super.review(ev, now); }
}

export class Rescan {
  /* engine, archives: canlı motor ve arşivleri; found(görünümler, çizimler): bulunan deprem */
  constructor(engine, archives, { store, found, clock, warn, rest = s => new Promise(r => setTimeout(r, 1000 * s)) }) {
    const { inv } = engine, band = k => Math.floor(inv[k].lon / 2);
    Object.assign(this, { live: engine, sources: archives, store, found, clock, warn, rest, inv: Object.fromEntries(Object.entries(inv).map(([k, { live, ...s }]) => [k, s])), count: 0 });
    this.keys = Object.keys(inv).filter(k => "vel" in inv[k] && archives.some(v => v.name === inv[k].src)).sort((x, y) => band(x) - band(y) || (inv[x].lat - inv[y].lat) * (band(x) % 2 ? 1 : -1));        // sınır ötesindekiler de gerekir: Romanya'daki depremin dalgası Trakya'da bir deprem sanılmasın (25.12.2026). Komşular art arda okunur: ikişer derecelik şeritlerde bir yukarı bir aşağı
    this.begin();
  }
  /* Saklanan yerden, boş bir motorla. Üç kez yarıda kalan dilim atlanır: motoru durduran o olabilir */
  begin() {
    const { live: { places, picker, tab: table, sites, learned, assoc }, store, clock, warn } = this;
    this.engine = new Second({ inv: this.inv, places, picker, table, calibration: { stations: sites }, learned, assoc: Object.create(assoc, { doubts: { value: [], writable: true } }), clock: () => this.now, warn,
      old: s => { const got = store.known(s.t0, s.lat, s.lon); return got && store.list.get(got[0]); }, notify: (kind, data) => { if (kind === "waves") this.plots.set(data.id, data.data); } });
    this.archives = this.sources.map(v => Object.create(v, { engine: { value: this.engine } }));
    const { at, tries } = store.scanned(), from = Math.max(at - REREAD, clock() - DEEPEST) + (tries < 3 ? 0 : SLICE);
    if (tries >= 3) { warn(`ikinci tarama: ${new Date(1000 * from).toISOString()} öncesindeki dilim üç kez yarıda kaldı, atlandı`); store.scanned(from + REREAD); }
    Object.assign(this, { at: from, idle: true, plots: new Map(), base: 0, mark: clock(), held: 0 });
  }
  /* İkinci motorun saati: dilimin sonundan başlar, beklerken durur */
  get now() { return this.base + (this.held || this.clock()) - this.mark; }
  async hold(sec) { this.held = this.clock(); await this.rest(sec); this.mark += this.clock() - this.held; this.held = 0; }
  /* Canlı motorun boş anında bir adım. → sırada iş var mı */
  step() { if (!this.calm()) return false; const { engine: e } = this, more = e.step() || e.calls.some(c => e.end(c.key) >= c.ends[0]); this.idle = !more && !e.fresh.size; return more; }
  calm() { return this.live.waves.bytes < HEAVY && !this.live.events.some(e => (magOf(e)[0] ?? 0) >= GREAT); }
  goes(stop) { return !stop.on && this.calm(); }

  /* stop.on verilene dek dönmez */
  async run(stop) {
    await this.hold(BOOT);
    for (let again = false; !stop.on;) try {
      if (again) { this.begin(); again = false; }
      if (this.at + SLICE > this.clock() - BEHIND || !this.calm()) await this.hold(30); else again = !await this.attempt(stop);
    } catch (e) { this.warn(`ikinci tarama: ${e.stack}`); again = true; await this.hold(60); }
  }
  /* Dilime başlandığı yazılır: motor ortasında çökerse izi kalır */
  async attempt(stop) {
    const { at, tries } = this.store.scanned();
    this.store.scanned(at, tries + 1);
    const done = await this.slice(stop);
    if (!done) this.store.scanned(at, tries);
    return done;
  }

  /* → dilim bitti mi (canlı motorun belleği ya da büyük bir deprem gerektirirse yarıda kalır) */
  async slice(stop) {
    const { engine, inv, at } = this, end = at + SLICE, left = [...this.keys], busy = () => engine.events.some(e => engine.keeps(e)) || engine.doubts.some(d => engine.keeps(d));
    Object.assign(this, { base: Math.max(this.now, end + LAG), mark: this.clock() });
    engine.waves.rings.clear(); engine.gates.clear();                           // öncekinin son saniyeleri yeniden okunur: ön tetikleyici sınıra ısınmış gelir
    Object.assign(engine, { edge: 0, from: at, blind: new Set(this.live.blind), others: this.store.recent(at - SLICE / 2).filter(e => e.t0 < end) });
    while (left.length) {
      const { src } = inv[left[0]], archive = this.archives.find(a => a.name === src), keys = left.filter(k => inv[k].src === src).slice(0, Math.min(archive.cfg.batch, MOST));
      for (const k of keys) left.splice(left.indexOf(k), 1);
      if (!await this.ask(archive, keys.flatMap(key => inv[key].vel.codes.slice(0, engine.blind.has(key) ? 3 : 1).map(cha => ({ key, cha, loc: inv[key].vel.loc, a: at - TAIL, b: end }))), stop)) return false;
    }
    do await this.rest(1); while (!this.idle && this.goes(stop));
    engine.edge = end - EDGE;
    for (const ev of engine.events) ev.born = this.now;                         // yeni kayıtlarla sık sık bakılır
    for (let quiet = 0, rows; quiet < 5; quiet++) {
      for (const a of this.archives) while (rows = a.event(this.now)) for (quiet = 0; rows.length;) if (!await this.ask(a, rows.splice(0, 12), stop)) return false;
      if (!this.idle) quiet = 0;
      await this.rest(busy() ? 5 : 1);
      if (!this.goes(stop)) return false;
    }
    for (const ev of engine.events) if (ev.sol.t0 < engine.edge) {
      if (engine.open(ev.sol) && ev.shown && ev.weak === null) { engine.again(ev); const plots = engine.snapshot(ev) ?? this.plots.get(ev.id); if (this.found(engine.views(ev, "kesin"), plots)) this.count++; }
      ev.plots.clear();
    }
    engine.doubts = engine.doubts.filter(d => d.sol.t0 >= end - EDGE);
    this.plots.clear();
    this.at = end;
    this.store.scanned(end - EDGE);
    return true;
  }
  /* Tek istek; gelen kayıt okunurken sıradaki istenir. Üç kez hata veren atlanır; Kandilli kapalıysa açılması beklenir. Sunucu ayaktaysa hata isteğin içindedir: istasyonlar tek tek sorulur. → sürdürülebilir mi */
  async ask(archive, rows, stop) {
    const got = new Set(), since = this.clock();
    for (let wait = 20; rows.length && this.goes(stop); wait = Math.min(2 * wait, 600)) {
      try { await archive.fetch(rows, got); break; } catch (e) {
        this.warn(`ikinci tarama, ${archive.name}: ${e.message}`);
        got.delete([...got].pop());                                             // bağlantı bunun ortasında kopmuş olabilir
        rows = rows.filter(r => !got.has(r.key));
        const up = archive.ok > since, keys = new Set(rows.map(r => r.key));     // canlı motor bu arada yanıt almış
        if (wait > 40 && up && keys.size > 1) { for (const k of keys) if (!await this.ask(archive, rows.filter(r => r.key === k), stop)) return false; }
        if (wait > 40 && (up || archive.name !== "koeri")) break;
        for (let left = wait; left > 0 && this.goes(stop); left -= 20) await this.hold(20);
      }
    }
    this.idle = false;
    do await this.rest(archive.pause); while (!this.idle && this.engine.waves.bytes > FULL && this.goes(stop));
    return this.goes(stop);
  }
}
