/* Ana motora ulaşılamayınca kullanılan yollar: ev motorunun depoya yazdığı çözümler ve bu cihazda çalışan motor. Yalnız o zaman yüklenir */
import { ON, S, h, json, live, now } from "./app.js";

let ask = S.ask, brain = null, serial = 0;                                      // ask: bu cihazdaki motorun bulmadığı depremler nereden sorulur
const mine = new Set(), waiting = new Map(), box = h("p");

/* ---------- bu cihazda çalışan motor (motor/isci.js) ---------- */
export function offer(trouble = "") {
  box.replaceChildren(brain ? "Motor bu cihazda çalışıyor; sayfa açık kaldıkça depremleri burada çözer. " : `${trouble || "Ana motora şu an ulaşılamıyor."} Motoru bu cihazda çalıştırabilirsiniz: canlı kayıtları doğrudan alır, saatte yaklaşık 160 MB veri kullanır. `,
    h("button", { onclick: () => { if (brain) { stop(); live("", "Motor bu cihazda durduruldu"); } else start(); offer(); } }, brain ? "Durdur" : "Bu cihazda çalıştır"));
  if (!box.isConnected) document.querySelector(".top").after(box);
}
export function stop() {
  brain?.terminate();
  waiting.forEach(done => done(null)); waiting.clear();
  brain = null; S.local = false; S.ask = ask;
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
  S.local = true;
  S.ask = path => mine.has(path.split("/")[2]) ? new Promise(done => { waiting.set(++serial, done); brain.postMessage({ id: serial, path }); }) : ask(path);
  live("", "Motor bu cihazda başlatılıyor…");
}

/* ---------- depo: Python motoru çözümlerini "veri" dalına yazar (deprem/yayin.py) ---------- */
export function repo(name) {
  const base = `https://raw.githubusercontent.com/${name}/veri/`;
  let last = null, rung = 0, soon;
  ask = S.ask = path => { const [, , id, waves] = path.split("/"), e = S.events.get(id); return e ? json(`${base}${waves ? "dalga" : "deprem"}/${id}-${Math.round(e.updated * 10)}.json`) : null; };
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
    const age = last && now() - last.now, ago = age < 7200 ? `${Math.round(age / 60)} dk` : `${Math.round(age / 3600)} saat`, on = last && age < 720 && last.status.live_age < 300;                             // motor en geç 5 dakikada bir bildirir
    if (on) { stop(); live("on", `Motor çalışıyor · son bildirim ${ago} önce`); }
    else { if (!S.local) live("bad", last ? `Motor şu an kapalı · son bildirim ${ago} önce` : "Veri alınamadı, yeniden deneniyor"); offer(); }
    setTimeout(poll, last ? 60000 : 5000);
  }
  poll();
}
