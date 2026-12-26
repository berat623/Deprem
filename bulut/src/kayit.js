/* Depremlerin kalıcı kaydı: Durable Object'in SQLite'ı. Arayüzü bellektekiyle aynıdır (deprem/web/motor/store.js); dalga çizimleri sıkıştırılmış saklanır.
   Ücretsiz planda günde 100 bin satır yazılabilir (dizinin her kaydı da bir satır), 5 milyon satır okunabilir, 1 GB yer vardır */
import { brief, earlier, newest, same } from "../../deprem/web/motor/store.js";

const pipe = (data, through) => new Response(new Response(data).body.pipeThrough(through));
export const inflate = data => pipe(data, new DecompressionStream("gzip")).text();
const write = (table, ...columns) => `INSERT INTO ${table} VALUES(${columns.map(() => "?")}) ON CONFLICT(id) DO UPDATE SET ${columns.slice(1).map(c => `${c} = excluded.${c}`)}`;
const EVENT = write("event", "id", "t0", "lat", "lon", "mag", "npick", "brief", "full"), WAVE = write("wave", "id", "data"), REPORT = write("report", "id", "at", "name", "data"), ATTEMPT = write("attempt", "id", "at");

export class Store {
  /* sync: yazılanın diske ulaşmasını bekler */
  constructor(sql, { clock = () => Date.now() / 1000, sync = null, warn = console.warn } = {}) {
    const now = clock();
    Object.assign(this, { sql, clock, sync, warn, list: new Map(), from: now - 38 * 86400, fresh: new Map(), swept: now, failed: 0, used: { since: Math.round(now), written: 0, read: 0 } });
    sql.exec(`CREATE TABLE IF NOT EXISTS event(id TEXT PRIMARY KEY, t0 REAL, lat REAL, lon REAL, mag REAL, npick INT, brief TEXT, full TEXT);
      CREATE INDEX IF NOT EXISTS event_t0 ON event(t0);
      CREATE TABLE IF NOT EXISTS wave(id TEXT PRIMARY KEY, data BLOB);
      CREATE TABLE IF NOT EXISTS report(id TEXT PRIMARY KEY, at REAL, name TEXT, data BLOB);
      CREATE TABLE IF NOT EXISTS attempt(id TEXT PRIMARY KEY, at REAL);`);
    this.seen = { at: 0, tries: 0 };
    try { this.run("CREATE TABLE IF NOT EXISTS scan(id INTEGER PRIMARY KEY, at REAL, tries INT)"); Object.assign(this.seen, this.run("SELECT at, tries FROM scan")[0]); } catch (e) { this.warn(`taramanın yeri okunamadı: ${e.message}`); }        // günlük yazma sınırı dolmuşken kurulan yeni sürüm de açılsın
    /* Son 38 günün özetleri bellekte de durur (bir haftalık raporun 30 gün öncesi): tablo her sayfa açılışında ve raporda baştan okunursa büyük bir artçı dizisinde günlük okuma sınırı dolar */
    for (const { id, brief } of this.run("SELECT id, brief FROM event WHERE t0 >= ?", this.from)) this.list.set(id, JSON.parse(brief));
    /* Yeniden başlatmadan kalan ikinci kayıt: motorun ayırmadığı, 3 saniye ve 20 km içindeki iki deprem aynısıdır; okuması çok olan, eşitse sonraki kalır */
    const week = [...this.list.values()].filter(e => e.t0 > now - 7 * 86400 && !e.twin).sort((a, b) => a.t0 - b.t0);
    week.forEach((a, i) => { for (let j = i + 1, b; (b = week[j]) && b.t0 - a.t0 <= 3; j++) if (Math.abs(a.lat - b.lat) < 0.2 && Math.abs(a.lon - b.lon) < 0.2) this.cancel(a.npick > b.npick || a.npick === b.npick && a.id > b.id ? b.id : a.id); });
  }
  run(query, ...values) { const c = this.sql.exec(query, ...values), rows = c.toArray(); this.used.written += c.rowsWritten; this.used.read += c.rowsRead; return rows; }
  /* Motor açılalı yazılan ve okunan satırlar, kaplanan yer */
  usage() { return { ...this.used, mb: Math.round(this.sql.databaseSize / 1e6) }; }

  /* Etkin bir depremin çözümü ve çizimi 25 dakika boyunca durmadan değişir: ilki hemen, sonrakiler 1, 2, 4 ve 8 dakika arayla yazılır.
     Yazılamayan (günlük sınır dolmuş olabilir) motoru durdurmaz, on dakikada bir yeniden denenir */
  put(key, ...todo) { this.fresh.set(key, { next: 0, gap: 60, ...this.fresh.get(key), todo }); this.flush(); }
  flush() {
    const now = this.clock(), attempt = (f, then) => { try { f(); } catch (e) { then?.(); if (now - this.failed > 600) { this.failed = now; this.warn(`kayıt yazılamadı: ${e.message}`); } } };
    for (const [key, v] of this.fresh) {
      if (v.todo && now >= v.next) attempt(() => { this.run(...v.todo); Object.assign(v, { next: now + v.gap, gap: Math.min(2 * v.gap, 600), todo: null }); }, () => { v.next = now + 600; });
      else if (!v.todo && now > v.next + 1200) this.fresh.delete(key);
    }
    for (const [key] of [...this.fresh].filter(([, v]) => v.todo).slice(0, -300)) this.fresh.delete(key);                                          // hiç yazılamıyorsa bellek dolmasın
    if (now - this.swept > 3600) { this.swept = now; attempt(() => this.sweep()); }
  }
  /* Yazılmayı bekleyen, yoksa tablodaki değer. Silinmeyi bekleyen yok sayılır */
  held(table, column, id) { const todo = this.fresh.get(`${table} ${id}`)?.todo; return todo ? todo[2] && todo.at(-1) : this.run(`SELECT ${column} FROM ${table} WHERE id = ?`, id)[0]?.[column]; }
  /* Çizimler (deprem başına yaklaşık 125 KB) yer yettikçe durur; azalınca 4.0'dan küçük en eski depremlerinki silinir */
  sweep() { if (this.sql.databaseSize > 7e8) this.run("DELETE FROM wave WHERE id IN (SELECT w.id FROM event e JOIN wave w ON w.id = e.id WHERE e.mag < 4 ORDER BY e.t0 LIMIT (SELECT count(*) / 20 + 1 FROM wave))"); }

  save(e) { const b = brief(e), key = `event ${e.id}`; this.list.set(e.id, b); if (e.status === "kesin") this.fresh.delete(key); this.put(key, EVENT, e.id, e.t0, e.lat, e.lon, e.mag, e.npick, JSON.stringify(b), JSON.stringify(e)); }
  cancel(id) { this.list.delete(id); for (const t of ["event", "wave", "report", "attempt"]) { this.fresh.delete(`${t} ${id}`); this.put(`${t} ${id}`, `DELETE FROM ${t} WHERE id = ?`, id); } }
  recent(since, minmag = -9) { return since >= this.from ? newest(this.list, since, minmag) : this.run("SELECT brief FROM event WHERE t0 >= ? AND mag >= ? ORDER BY t0 DESC LIMIT 5000", since, minmag).map(r => JSON.parse(r.brief)); }
  before(t, n) { const near = earlier(this.list, t, n).filter(e => e.t0 >= this.from); return near.length === n ? near : [...near, ...this.run("SELECT brief FROM event WHERE t0 < ? ORDER BY t0 DESC LIMIT ?", Math.min(t, this.from), n - near.length).map(r => JSON.parse(r.brief))]; }
  get(id) { const full = this.held("event", "full", id); return full ? JSON.parse(full) : null; }
  between(a, b, n) { return this.run("SELECT full FROM event WHERE t0 > ? AND t0 < ? ORDER BY t0 LIMIT ?", a, b, n).map(r => JSON.parse(r.full)); }
  async saveWaves(id, data) { const file = new Uint8Array(await pipe(JSON.stringify(data), new CompressionStream("gzip")).arrayBuffer()); if (this.list.has(id)) this.put(`wave ${id}`, WAVE, id, file); }       // sıkıştırılırken geri çekilmiş olabilir
  waves(id) { const data = this.held("wave", "data", id); return data ? new Uint8Array(data) : null; }
  saveReport(id, file, at) { if (file) this.run(REPORT, id, at, file.name, file.data); else this.run("DELETE FROM report WHERE id = ?", id); }
  report(id) { const [r] = this.run("SELECT name, data FROM report WHERE id = ?", id); return r ? { name: r.name, data: new Uint8Array(r.data) } : null; }
  reports() { return this.run("SELECT r.id, r.at, e.t0, e.lat, e.lon, e.mag FROM report r JOIN event e ON e.id = r.id").map(r => ({ ...r })); }
  async attempt(id, at) { if (at) this.run(ATTEMPT, id, at); else this.run("DELETE FROM attempt WHERE id = ?", id); await this.sync?.(); }
  attempts() { return this.run("SELECT id, at FROM attempt").map(r => ({ ...r })); }
  /* İkinci taramanın geldiği an ve o yerde kaç kez yarım kaldığı; verilirse saklanır (günlük yazma sınırı dolduysa bir sonraki dilimde) */
  scanned(at = null, tries = 0) { if (at !== null) { this.seen = { at, tries }; try { this.run("INSERT INTO scan VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, tries = excluded.tries", at, tries); } catch (e) { this.warn(`taramanın yeri yazılamadı: ${e.message}`); } } return this.seen; }
  known(t0, lat, lon, skip) { return same(t0 - 12 >= this.from ? this.list : this.run("SELECT id, t0, lat, lon, npick FROM event WHERE t0 BETWEEN ? AND ?", t0 - 12, t0 + 12), t0, lat, lon, skip); }
}
