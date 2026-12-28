/* SeedLink v3 ve v4 istemcisi: canlı miniSEED akışı, kopunca kaldığı yerden devam. Python sürümü: deprem/seedlink.py
   Taşıyıcıdan bağımsızdır: open(server) → { read(): Promise<Uint8Array | null>, write(metin), close() }; `socket` WebSocket'li hâlidir */
import { header } from "./mseed.js";

/* Açıklamaları: deprem/config.py */
export const SERVERS = [
  { name: "earthscope", host: "rtserve.earthscope.org", port: 18000, proto: 3, web: "wss://rtserve.earthscope.org/seedlink" }, { name: "geofon", host: "geofon.gfz.de", port: 18000, proto: 4 },
  { name: "niggg", host: "195.96.231.100", port: 18000, proto: 3, single: true }, { name: "snac", host: "snac.gein.noa.gr", port: 18000, proto: 3, single: true },
];
const STALL = 60, BACKLOG = 900;                                                // s; bu kadar süre paket gelmezse bağlantı yenilenir; kopmadan sonra en çok bu kadar geriye gidilir
const LEASE = 900;                                                              // s; yedek kapıda kalma süresi: sonra asıl kapı yeniden denenir
const latin = b => String.fromCharCode(...b), sleep = s => new Promise(r => setTimeout(r, 1000 * s));

/* Sunucudan istenecek kanallar: istasyon → [[loc, bant]] */
export const selection = (inv, server) => new Map(Object.entries(inv).filter(([, s]) => s.live === server).map(([k, s]) => [k, ["vel", "acc"].filter(g => g in s).map(g => [s[g].loc, s[g].band])]));

class Reader {
  constructor(link) { this.link = link; this.buf = new Uint8Array(65536); this.a = this.b = 0; }
  get size() { return this.b - this.a; }
  async more() {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("yanıt yok")), 1000 * STALL); });
    let got;
    try { got = await Promise.race([this.link.read(), late]); } finally { clearTimeout(timer); }
    if (!got) throw new Error("bağlantı kapandı");
    if (this.b + got.length > this.buf.length) {
      const next = this.size + got.length > this.buf.length ? new Uint8Array(2 * (this.size + got.length)) : this.buf;
      next.set(this.buf.subarray(this.a, this.b)); this.b = this.size; this.a = 0; this.buf = next;
    }
    this.buf.set(got, this.b); this.b += got.length;
  }
  async need(n) { while (this.size < n) await this.more(); }
  take(n) { this.a += n; return this.buf.subarray(this.a - n, this.a); }
  async line() { for (let i = 0; ; i++) { await this.need(i + 1); if (this.buf[this.a + i] === 10) return latin(this.take(i + 1)).trim(); } }
}

/* Tarayıcının tek yolu, buluttaki motorun yedeği */
export const socket = ({ web }) => new Promise((yes, no) => {
  const ws = new WebSocket(web, "SeedLink3.1"), queue = [], text = new TextEncoder();
  let wake = () => {}, over = false;
  ws.binaryType = "arraybuffer";
  ws.onopen = () => yes({
    async read() { while (!queue.length) { if (over) return null; await new Promise(r => { wake = r; }); } return queue.shift(); },
    write: t => ws.send(text.encode(t)), close: () => ws.close(),
  });
  ws.onmessage = m => { queue.push(typeof m.data === "string" ? text.encode(m.data) : new Uint8Array(m.data)); wake(); };
  ws.onclose = () => { over = true; wake(); no(new Error("bağlanılamadı")); };
});

/* Yanıt vermeyen kapı beklenmez; bağlantı sonradan açılırsa kapatılır */
async function within(s, opening) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("kapı açılmıyor")), 1000 * s); });
  try { return await Promise.race([opening, late]); } catch (e) { opening.then(link => link.close(), () => {}); throw e; } finally { clearTimeout(timer); }
}

async function session({ open, server, stations, onData, clock, backlog, patience, going }, last) {
  const link = await within(patience, open(server)), rd = new Reader(link), v4 = server.proto === 4;
  try {
    link.write("HELLO\r\n"); await rd.line(); await rd.line();
    if (v4) { link.write("SLPROTO 4.0\r\n"); const r = await rd.line(); if (!r.startsWith("OK")) throw new Error(`SLPROTO reddedildi: ${r}`); }
    const now = clock(), cmds = [];
    for (const [key, sels] of stations) {
      const [net, sta] = key.split("."), t = new Date(1000 * Math.max(last.get(key) ?? now - backlog, now - BACKLOG)).toISOString().slice(0, 19);
      if (v4) cmds.push(`STATION ${net}_${sta}`, ...sels.map(([loc, b]) => `SELECT ${loc}_${b[0]}_${b[1]}_*`), `DATA ALL ${t}Z`);
      else cmds.push(`STATION ${sta} ${net}`, ...sels.map(([loc, b, c = "?"]) => `SELECT ${loc}${b}${c}.D`), `TIME ${t.replace(/[-T:]/g, ",")}`);
    }
    /* Komutlar birlikte gönderilir; single: bir kerede gelen komutların yalnız ilkini yanıtlayan eski sunucuya tek tek. Reddedilen istasyon ötekileri engellemez */
    for (const part of server.single ? cmds.map(c => [c]) : [cmds]) {
      link.write(part.map(c => c + "\r\n").join(""));
      for (const _ of part) await rd.line();
    }
    link.write("END\r\n");
    while (going()) {
      await rd.need(v4 ? 17 : 520);
      let size = 520, skip = 8, info = false;
      if (v4) {
        const h = rd.buf.subarray(rd.a, rd.a + 17);
        if (h[0] !== 83 || h[1] !== 69) throw new Error("beklenmeyen yanıt");   // "SE"
        skip = 17 + h[16]; size = skip + new DataView(h.buffer, h.byteOffset).getUint32(4, true); info = h[2] !== 50 && h[2] !== 51;                // yalnız miniSEED 2 ve 3
        await rd.need(size);
      } else info = latin(rd.buf.subarray(rd.a, rd.a + 6)) === "SLINFO";
      const body = rd.take(size).subarray(skip), r = info ? null : header(body);
      if (!r) continue;
      last.set(r.key, Math.max(last.get(r.key) ?? 0, r.t0 + r.n / r.sps));
      onData(body);                                                             // tampon yeniden kullanılır: alıcı saklayacağını kopyalar
    }
  } finally { link.close(); }
}

/* stop.on verilene dek dönmez. stations: istasyon → [[loc, bant]]; backlog: ilk açılışta geriye dönük saniye; retry: kopunca beklenecek süre (s); patience: kapının açılması için tanınan süre (s).
   web: sunucunun asıl kapısından hiç veri gelmeyince denenecek açıcı (26.12.2026'da EarthScope'un 18000 kapısı yeni bağlantı kabul etmedi, web kapısı çalışıyordu); arşivdeki gibi yalnız düşey kanallar istenir.
   quota: oradan günde alınacak en çok ileti. shortcut: Cloudflare gelen 20 iletiyi bir istek sayabilir, ücretsiz sınır günde 100.000 istek; 56 istasyonun düşeyi günde 1,28 milyon ileti */
export async function stream({ open, web, server, stations, onData, clock = () => Date.now() / 1000, backlog = 180, retry = 2, patience = 10, quota = 1.3e6, stop = {}, warn = () => {} }) {
  const last = new Map(), lean = new Map([...stations].map(([key, [[loc, band]]]) => [key, [[loc, band, "Z"]]])), day = () => Math.floor(clock() / 86400);
  let spare = false, today = day(), spent = 0, miss = 0;
  for (let wait = retry; !stop.on;) {
    const t = clock(), lease = Math.min(3600, LEASE * 2 ** Math.max(0, miss - 1));                              // asıl kapı üst üste kapalıysa 15 dk → 30 dk → 1 saate seyrelir
    let got = false;
    try { await session({ open: spare ? web : open, server, stations: spare ? lean : stations, onData: b => { got = true; spent += spare; onData(b); }, clock, backlog, patience, going: () => !stop.on && (!spare || clock() < t + lease && spent < quota) }, last); }
    catch (e) { warn(`${server.name} ${spare ? "yedek " : ""}bağlantısı: ${e.message}, ${wait.toFixed(0)} s sonra yeniden`); }
    if (day() !== today) { today = day(); spent = 0; }
    if (!spare) miss = got ? 0 : Math.min(miss + 1, 3);
    spare = !spare && !got && !!web && !!server.web && spent < quota;
    await sleep(wait);
    wait = clock() - t > 120 ? retry : Math.min(wait * 2, 30);
  }
}
