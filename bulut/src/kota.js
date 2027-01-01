/* Motorun günlük istek hakkı. Cloudflare'in ücretsiz planında bu nesne günde 100 bin istek alır: sayfanın bağlantısı ve soruları, uyanmalar, gelen her 20 WebSocket iletisi. Hak dolarsa motor 03.00'e dek durur.
   Bu yüzden önce motorun kendi işi ayrılır, ziyaretçiye artanı verilir */
const LIMIT = 95000, OWN = 10000, WEB = 65000;                                  // istek/gün: sayım hatasına pay bırakan sınır; motorun kendisi (20 s'de bir nefes, dakikada bir uyanma ve dış nabız ≈ 7.200); EarthScope'un yedek kapısı
const OPEN = 2000, RATE = 50, API_RATE = 30, API_RESERVE = 1500, WS_RESERVE = 3000, SHUT = 300;           // aynı anda açık sayfa; saniyede yeni bağlantı; saniyede önbellek dışı API (price birimiyle); harici API'nin ve yeni bağlantıların dokunamayacağı paylar; s, hak yokken yeniden sorma aralığı
/* Birden harcanabilecek birikim. Boşalınca yalnız günün kalanına eşit yayılan pay kadar dolar: tek bir saldırgan günün hakkını bir saatte bitiremez */
const BURST = { ws: 4000, api: 3000 }, EMPTY = 15;                              // EMPTY: s, birikim boşken yeniden sorma aralığı
const SHELF = 24, SHELF_BYTES = 8e6;                                            // nesnenin belleğinde duran hazır yanıtların sayısı ve boyutu (nesnede 128 MB var)

/* İsteğin motora yükü: uzun listeler ve dalga paketleri işlemciyi kat kat çok tutar */
export function price(path, q) {
  if (path === "api/events") { const h = q.has("before") ? 72 : Number(q.get("hours") ?? 168); return h > 240 ? 6 : h > 72 ? 3 : 1; }
  return path.endsWith("/waves") ? 3 : path.endsWith(".pdf") ? 2 : 1;
}
/* Hazır yanıtı saklar, sığmayan en eskileri atar */
export function shelve(map, key, made) {
  const size = m => m.packed?.byteLength ?? 2 * m.text.length;
  map.delete(key);
  if (size(made) > SHELF_BYTES) return made;
  map.set(key, made);
  let sum = 0; for (const m of map.values()) sum += size(m);
  for (const [k, m] of map) { if (map.size <= SHELF && sum <= SHELF_BYTES) break; map.delete(k); sum -= size(m); }
  return made;
}

/* Motor kendine istek göndermeli mi? (ms) fed: son gelen istek, rested: motorun son boş kaldığı an. Aralıksız işte 8 s, sakinken 20 s: gelen her istek 30 s'lik işlemci hakkını yeniler */
export const breathless = (now, fed = 0, rested = 0) => now - fed > 20000 || now - Math.max(fed, rested) > 8000;

export class Quota {
  constructor(sql, clock = () => Date.now() / 1000) {
    sql.exec("CREATE TABLE IF NOT EXISTS quota(id INTEGER PRIMARY KEY, day INT, used REAL)");
    const [row = { day: 0, used: 0 }] = sql.exec("SELECT day, used FROM quota").toArray();
    Object.assign(this, { sql, clock, day: row.day, used: row.used, web: 0, saved: 0, second: 0, opened: 0, apiHits: 0, tokens: { ...BURST }, filled: clock() });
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
  /* Birikimleri günün kalanına yayarak doldurur */
  fill() {
    const now = this.clock(), dt = now - this.filled, rest = Math.max(600, (1 - now / 86400 % 1) * 86400), left = this.left();
    this.filled = now;
    for (const [k, keep] of [["ws", WS_RESERVE], ["api", API_RESERVE]]) this.tokens[k] = Math.min(BURST[k], this.tokens[k] + Math.max(0, dt * (left - keep) / 2 / rest));
  }
  /* Ziyaretçinin isteği geri çevrilecekse kaç saniye sonra yeniden sorulacağı, yoksa 0. open: açık sayfa sayısı, cost: yükü (price) */
  refuse(path, open, cost = 1) {
    const s = Math.floor(this.clock());
    if (s !== this.second) { this.second = s; this.opened = 0; this.apiHits = 0; this.fill(); }
    if (path !== "ws") {
      const first = path === "api/hello" || path === "healthz";                 // sayfanın açılması birikime bağlı değildir: adresi sabit, kenarda saklanır
      if (this.left() <= (first ? 0 : API_RESERVE)) return SHUT;
      if (!first && this.tokens.api < cost) return EMPTY;
      if ((this.apiHits += cost) > API_RATE) return 2;
      if (!first) this.tokens.api -= cost;
      return 0;
    }
    if (open >= OPEN || this.left(this.clock() - this.web < 600 ? WEB : 0) < WS_RESERVE) return SHUT;
    if (this.tokens.ws < 1) return EMPTY;
    if (++this.opened > RATE) return 2;
    this.tokens.ws--;
    return 0;
  }
  save() {
    if (this.clock() - this.saved < 60) return;
    this.saved = this.clock();
    this.sql.exec("INSERT INTO quota VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET day = excluded.day, used = excluded.used", this.day, this.used);
  }
}
