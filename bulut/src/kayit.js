/* Depremlerin kalıcı kaydı: Durable Object'in SQLite'ı. Arayüzü bellektekiyle aynıdır (deprem/web/motor/store.js); dalga çizimleri sıkıştırılmış saklanır */
import { dist } from "../../deprem/web/motor/geo.js";
import { brief, newest } from "../../deprem/web/motor/store.js";

const pipe = (data, through) => new Response(new Response(data).body.pipeThrough(through));
export const inflate = data => pipe(data, new DecompressionStream("gzip")).text();

export class Store {
  /* sync: yazılanın diske ulaşmasını bekler */
  constructor(sql, now = Date.now() / 1000, sync = null) {
    Object.assign(this, { sql, sync, list: new Map(), from: now - 31 * 86400 });
    sql.exec(`CREATE TABLE IF NOT EXISTS event(id TEXT PRIMARY KEY, t0 REAL, lat REAL, lon REAL, mag REAL, npick INT, brief TEXT, full TEXT);
      CREATE INDEX IF NOT EXISTS event_t0 ON event(t0);
      CREATE TABLE IF NOT EXISTS wave(id TEXT PRIMARY KEY, data BLOB);
      CREATE TABLE IF NOT EXISTS report(id TEXT PRIMARY KEY, at REAL, name TEXT, data BLOB);
      CREATE TABLE IF NOT EXISTS attempt(id TEXT PRIMARY KEY, at REAL);`);
    for (const { full } of this.run("SELECT full FROM event WHERE brief LIKE '%\"front\"%'")) this.save(JSON.parse(full));                        // önceki sürümün geniş özetleri
    /* Yeniden başlatmadan kalan ikinci kayıt: 3 saniye ve 20 km içindeki iki deprem ayırt edilemez, aynısıdır; okuması çok olan, eşitse sonraki kalır */
    for (const { id } of this.run("SELECT DISTINCT a.id FROM event a JOIN event b ON b.t0 BETWEEN a.t0 - 3 AND a.t0 + 3 AND abs(a.lat - b.lat) < .2 AND abs(a.lon - b.lon) < .2 AND (b.npick, b.id) > (a.npick, a.id) WHERE a.t0 > ?", now - 7 * 86400)) this.cancel(id);
    this.run("DELETE FROM wave WHERE id IN (SELECT id FROM event WHERE t0 < ? AND mag < 4)", now - 30 * 86400);                                    // küçük depremlerin çizimleri 30 gün durur
    this.run("DELETE FROM report WHERE id NOT IN (SELECT id FROM report ORDER BY at DESC LIMIT 400)");                                           // yaklaşık 350 MB; ücretsiz planın yeri 1 GB
    /* Son ayın özetleri bellekte de durur: tablo her sayfa açılışında ve raporda baştan okunursa büyük bir artçı dizisinde günlük okuma sınırı (5 milyon satır) dolar */
    for (const { id, brief } of this.run("SELECT id, brief FROM event WHERE t0 >= ?", this.from)) this.list.set(id, JSON.parse(brief));
  }
  run(query, ...values) { return this.sql.exec(query, ...values).toArray(); }

  save(e) { const b = brief(e); this.run("INSERT OR REPLACE INTO event VALUES(?,?,?,?,?,?,?,?)", e.id, e.t0, e.lat, e.lon, e.mag, e.npick, JSON.stringify(b), JSON.stringify(e)); this.list.set(e.id, b); }
  cancel(id) { for (const t of ["event", "wave", "report", "attempt"]) this.run(`DELETE FROM ${t} WHERE id = ?`, id); this.list.delete(id); }
  recent(since, minmag = -9) { return since >= this.from ? newest(this.list, since, minmag) : this.run("SELECT brief FROM event WHERE t0 >= ? AND mag >= ? ORDER BY t0 DESC LIMIT 5000", since, minmag).map(r => JSON.parse(r.brief)); }
  get(id) { const [r] = this.run("SELECT full FROM event WHERE id = ?", id); return r ? JSON.parse(r.full) : null; }
  between(a, b, n) { return this.run("SELECT full FROM event WHERE t0 > ? AND t0 < ? ORDER BY t0 LIMIT ?", a, b, n).map(r => JSON.parse(r.full)); }
  async saveWaves(id, data) { this.run("INSERT OR REPLACE INTO wave VALUES(?,?)", id, new Uint8Array(await pipe(JSON.stringify(data), new CompressionStream("gzip")).arrayBuffer())); }
  waves(id) { const [r] = this.run("SELECT data FROM wave WHERE id = ?", id); return r ? new Uint8Array(r.data) : null; }
  saveReport(id, file, at) { if (file) this.run("INSERT OR REPLACE INTO report VALUES(?,?,?,?)", id, at, file.name, file.data); else this.run("DELETE FROM report WHERE id = ?", id); }
  report(id) { const [r] = this.run("SELECT name, data FROM report WHERE id = ?", id); return r ? { name: r.name, data: new Uint8Array(r.data) } : null; }
  reports() { return this.run("SELECT r.id, r.at, e.t0, e.lat, e.lon FROM report r JOIN event e ON e.id = r.id").map(r => ({ ...r })); }
  async attempt(id, at) { if (at) this.run("INSERT OR REPLACE INTO attempt VALUES(?,?)", id, at); else this.run("DELETE FROM attempt WHERE id = ?", id); await this.sync?.(); }
  attempts() { return this.run("SELECT id, at FROM attempt").map(r => ({ ...r })); }
  known(t0, lat, lon, skip) { const r = this.run("SELECT id, lat, lon, npick FROM event WHERE t0 BETWEEN ? AND ? ORDER BY abs(t0 - ?)", t0 - 12, t0 + 12, t0).find(r => !skip?.has(r.id) && dist(lat, lon, r.lat, r.lon) < 100); return r ? [r.id, r.npick] : null; }
}
