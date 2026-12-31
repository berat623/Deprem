/* Motorun günlük istek hakkı. Cloudflare'in ücretsiz planında bu nesne günde 100 bin istek alır: sayfanın bağlantısı ve soruları, uyanmalar, gelen her 20 WebSocket iletisi. Hak dolarsa motor 03.00'e dek durur.
   Bu yüzden önce motorun kendi işi ayrılır, ziyaretçiye artanı verilir */
const LIMIT = 95000, OWN = 20000, WEB = 65000;                                  // istek/gün: sayım hatasına pay bırakan sınır; motorun kendisi (20 s'de bir uyanma ve nabız, dakikada bir dış nabız ≈ 10.080; yoğunlukta 8 s'de bir nefes); EarthScope'un yedek kapısı
const OPEN = 2000, RATE = 50, API_RATE = 60, API_RESERVE = 1500, SHUT = 300;    // aynı anda açık sayfa; saniyede yeni bağlantı; saniyede önbellek dışı API; harici API'nin dokunamayacağı pay; s, hak yokken yeniden sorma aralığı

export class Quota {
  constructor(sql, clock = () => Date.now() / 1000) {
    sql.exec("CREATE TABLE IF NOT EXISTS quota(id INTEGER PRIMARY KEY, day INT, used REAL)");
    const [row = { day: 0, used: 0 }] = sql.exec("SELECT day, used FROM quota").toArray();
    Object.assign(this, { sql, clock, day: row.day, used: row.used, web: 0, saved: 0, second: 0, opened: 0, apiHits: 0 });
  }
  spend(n = 1) {
    const day = Math.floor(this.clock() / 86400);                               // sayaç 00.00 UTC'de sıfırlanır
    if (day !== this.day) { this.day = day; this.used = 0; }
    this.used += n;
  }
  /* EarthScope'un yedek kapısından gelen ileti */
  frame() { this.spend(1 / 20); this.web = this.clock(); }
  /* Günün kalanında motorun işinden artacak istek */
  left(more = 0) { this.spend(0); return LIMIT - this.used - (1 - this.clock() / 86400 % 1) * (OWN + more); }
  /* Yedek kapı açılabilir, açıksa sürebilir mi? */
  spare() { return this.left() > 1000; }
  /* Ziyaretçinin isteği geri çevrilecekse kaç saniye sonra yeniden sorulacağı, yoksa 0. open: açık sayfa sayısı */
  refuse(path, open) {
    const s = Math.floor(this.clock());
    if (s !== this.second) { this.second = s; this.opened = 0; this.apiHits = 0; }
    if (path !== "ws") {
      const reserve = path === "api/hello" || path === "healthz" ? 0 : API_RESERVE;
      if (this.left() <= reserve) return SHUT;
      return ++this.apiHits > API_RATE ? 2 : 0;
    }
    if (open >= OPEN || this.left(this.clock() - this.web < 600 ? WEB : 0) < 3000) return SHUT;
    return ++this.opened > RATE ? 2 : 0;
  }
  save() {
    if (this.clock() - this.saved < 60) return;
    this.saved = this.clock();
    this.sql.exec("INSERT INTO quota VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET day = excluded.day, used = excluded.used", this.day, this.used);
  }
}
