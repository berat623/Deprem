/* Depremlerin kalıcı kaydı: Durable Object'in SQLite'ı. Arayüzü bellektekiyle aynıdır (deprem/web/motor/store.js); dalga çizimleri sıkıştırılmış saklanır */
import { dist } from "../../deprem/web/motor/geo.js";
import { brief } from "../../deprem/web/motor/store.js";

const pipe = (data, through) => new Response(new Response(data).body.pipeThrough(through));
export const inflate = data => pipe(data, new DecompressionStream("gzip")).text();

export class Store {
  constructor(sql, now = Date.now() / 1000) {
    this.sql = sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS event(id TEXT PRIMARY KEY, t0 REAL, lat REAL, lon REAL, mag REAL, npick INT, brief TEXT, full TEXT);
      CREATE INDEX IF NOT EXISTS event_t0 ON event(t0);
      CREATE TABLE IF NOT EXISTS wave(id TEXT PRIMARY KEY, data BLOB);`);
    for (const { full } of this.run("SELECT full FROM event WHERE brief LIKE '%\"front\"%'")) this.save(JSON.parse(full));                        // önceki sürümün geniş özetleri
    /* Yeniden başlatmadan kalan ikinci kayıt: 3 saniye ve 20 km içindeki iki deprem ayırt edilemez, aynısıdır; okuması çok olan, eşitse sonraki kalır */
    for (const { id } of this.run("SELECT DISTINCT a.id FROM event a JOIN event b ON b.t0 BETWEEN a.t0 - 3 AND a.t0 + 3 AND abs(a.lat - b.lat) < .2 AND abs(a.lon - b.lon) < .2 AND (b.npick, b.id) > (a.npick, a.id) WHERE a.t0 > ?", now - 7 * 86400)) this.cancel(id);
    this.run("DELETE FROM wave WHERE id IN (SELECT id FROM event WHERE t0 < ? AND mag < 4)", now - 30 * 86400);                                    // küçük depremlerin çizimleri 30 gün durur
  }
  run(query, ...values) { return this.sql.exec(query, ...values).toArray(); }

  save(e) { this.run("INSERT OR REPLACE INTO event VALUES(?,?,?,?,?,?,?,?)", e.id, e.t0, e.lat, e.lon, e.mag, e.npick, JSON.stringify(brief(e)), JSON.stringify(e)); }
  cancel(id) { this.run("DELETE FROM event WHERE id = ?", id); this.run("DELETE FROM wave WHERE id = ?", id); }
  recent(since, minmag = -9) { return this.run("SELECT brief FROM event WHERE t0 >= ? AND mag >= ? ORDER BY t0 DESC LIMIT 5000", since, minmag).map(r => JSON.parse(r.brief)); }
  get(id) { const [r] = this.run("SELECT full FROM event WHERE id = ?", id); return r ? JSON.parse(r.full) : null; }
  between(a, b, n) { return this.run("SELECT full FROM event WHERE t0 > ? AND t0 < ? ORDER BY t0 LIMIT ?", a, b, n).map(r => JSON.parse(r.full)); }
  async saveWaves(id, data) { this.run("INSERT OR REPLACE INTO wave VALUES(?,?)", id, new Uint8Array(await pipe(JSON.stringify(data), new CompressionStream("gzip")).arrayBuffer())); }
  waves(id) { const [r] = this.run("SELECT data FROM wave WHERE id = ?", id); return r ? new Uint8Array(r.data) : null; }
  known(t0, lat, lon, skip) { const r = this.run("SELECT id, lat, lon, npick FROM event WHERE t0 BETWEEN ? AND ? ORDER BY abs(t0 - ?)", t0 - 12, t0 + 12, t0).find(r => !skip?.has(r.id) && dist(lat, lon, r.lat, r.lon) < 100); return r ? [r.id, r.npick] : null; }
}
