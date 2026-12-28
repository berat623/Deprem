/* Ana motora ulaşılamayınca kullanılan yollar: listenin kopyaları, ev motorunun depoya yazdığı çözümler ve bu cihazda çalışan motor. Yalnız o zaman yüklenir */
import { ON, S, h, json, now, when } from "./app.js";

let ask = S.ask, brain = null, serial = 0;                                      // ask: bu cihazdaki motorun bulmadığı depremler nereden sorulur
const mine = new Set(), waiting = new Map(), box = h("p");

/* ---------- bu cihazda çalışan motor (motor/isci.js) ---------- */
export function offer(trouble = "") {
  box.replaceChildren(brain ? "Motor bu cihazda çalışıyor; sayfa açık kaldıkça depremleri burada çözer. " : `${trouble || "Ana motora şu an ulaşılamıyor."} Motoru bu cihazda çalıştırabilirsiniz: canlı kayıtları doğrudan alır, saatte yaklaşık 160 MB veri kullanır. `,
    h("button", { onclick: () => { if (brain) stop(); else start(); offer(); } }, brain ? "Durdur" : "Bu cihazda çalıştır"));
  if (!box.isConnected) document.querySelector(".top").after(box);
}
export function stop() {
  clearTimeout(timer); timer = null; S.copy = false; gap = 60000;
  brain?.terminate();
  waiting.forEach(done => done(null)); waiting.clear();
  brain = null; S.ask = ask;
  box.remove();
}
function start() {
  brain = new Worker(new URL("motor/isci.js", import.meta.url), { type: "module" });
  brain.onerror = () => { stop(); offer("Motor bu cihazda başlatılamadı, tarayıcınız desteklemiyor olabilir."); };
  brain.onmessage = ({ data: d }) => {
    if (d.reply) { waiting.get(d.reply)?.(d.body); waiting.delete(d.reply); }
    else if (d.type === "fail") { stop(); offer(`Motor bu cihazda başlatılamadı: ${d.error}.`); }
    else if (d.type !== "hello" || !S.events.size) { if (d.type === "event") mine.add(d.event.id); ON[d.type](d); }        // eldeki liste kalsın
  };
  S.ask = path => { const clean = path.split("?")[0]; return mine.has(clean.split("/")[2]) ? new Promise(done => { waiting.set(++serial, done); brain.postMessage({ id: serial, path: clean }); }) : ask(path); };
}

/* ---------- kopya: motor yeni bağlantı almıyorsa (ziyaretçi seli) liste onun veri merkezinde saklanan yanıtından, o da yoksa sitenin yarım saatte bir yenilenen dosyasından okunur ----------
   Bağlantı kurulunca `stop` durdurur. Giderek seyrekleşir, arkadaki sekmede bekler: her soru günlük istek hakkından gider */
let timer = null, gap = 60000, seen = 0;
export async function copy(hosts, tired) {
  if (timer || brain) return;
  const mine = timer = {};
  let m = null;
  for (const url of [...hosts.map(host => `${host}api/hello`), "son.json"]) if (m = await json(url)) break;
  if (timer !== mine) return;                                                   // bu arada bağlantı kuruldu
  S.copy = !!m;
  if (!m) { timer = null; if (tired) offer(); return; }
  if (m.now > seen) { seen = m.now; ON.hello({ ...m, now: Date.now() / 1000 }); }                                             // kopyanın saati eski, sayfanın saati ona uymasın
  box.replaceChildren(`Son güncelleme ${when(seen)[1]}`);
  if (!box.isConnected) document.querySelector(".top").after(box);
  const again = () => { if (document.hidden) document.addEventListener("visibilitychange", again, { once: true }); else if (S.copy) { timer = null; copy(hosts, tired); } };
  timer = setTimeout(again, gap); gap = Math.min(600000, 1.5 * gap);
}

/* ---------- depo: Python motoru çözümlerini "veri" dalına yazar (deprem/yayin.py) ---------- */
export function repo(name) {
  const base = `https://raw.githubusercontent.com/${name}/veri/`;
  let last = null, rung = 0, soon;
  ask = S.ask = path => { const [, , id, waves] = path.split("?")[0].split("/"), e = S.events.get(id); return e ? json(`${base}${waves ? "dalga" : "deprem"}/${id}-${Math.round(e.updated * 10)}.json`) : null; };
  function take(m) {
    if (!m || m.now <= (last?.now ?? 0)) return;
    if (!last) { ON.hello({ ...m, now: Date.now() / 1000 }); listen(m.bell); }                                                  // dosyanın saati eski olabilir, sayfanın saati ona uymasın
    else {
      const ids = new Set(m.events.map(e => e.id));
      for (const id of [...S.events.keys()]) if (!ids.has(id) && !mine.has(id)) ON.cancel({ id });
      for (const event of m.events) if (S.events.get(event.id)?.updated !== event.updated) ON.event({ event });
    }
    last = m;
  }
  /* Zil, yeni sürümün numarasını söyler; dosyası depoda hazırdır */
  function listen(bell) {
    const s = new EventSource(`${bell}/sse?since=10m`);
    s.onmessage = e => {
      const v = +JSON.parse(e.data).message;
      if (!(v > Math.max(rung, last.now) && v < Date.now() / 1000 + 30)) return;
      rung = v;
      clearTimeout(soon);
      soon = setTimeout(async () => take(await json(`${base}ozet/${rung}.json`)), 200);
    };
    s.onerror = () => { if (s.readyState === 2) setTimeout(listen, 60000, bell); };
  }
  async function poll() {                                                       // zil kaçarsa diye; GitHub bu dosyayı 5 dakika önbellekte tutar
    take(await json(`${base}ozet.json`, { cache: "no-store" }));
    const age = last && now() - last.now, ago = age < 7200 ? `${Math.round(age / 60)} dk` : `${Math.round(age / 3600)} saat`;
    if (last && age < 720 && last.status.live_age < 300) stop();                // motor en geç 5 dakikada bir bildirir
    else offer(last ? `Motor şu an kapalı, son bildirim ${ago} önce.` : "Veri alınamadı, yeniden deneniyor.");
    setTimeout(poll, last ? 60000 : 5000);
  }
  poll();
}
