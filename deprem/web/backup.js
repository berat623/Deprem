/* Canlı bağlantı kurulamayınca kullanılan yedek yol: motorun kenar önbelleği veya statik kopya (son.json). Yalnız gerekince yüklenir */
import { LIST, ON, S, h, json, when, whole } from "./app.js";

const box = h("p");
let timer = null, gap = 60000, seen = 0;

export function stop() {
  clearTimeout(timer); timer = null; S.copy = false; gap = 60000;
  box.remove();
}

export async function copy(hosts) {
  if (timer) return;
  const mine = timer = {};
  let m = null;
  for (const url of [...hosts.map(host => host + LIST), "son.json"]) if (m = whole(await json(url))) break;
  if (timer !== mine) return;
  S.copy = !!m;
  if (!m) { timer = null; return; }
  if (m.now > seen) { seen = m.now; ON.hello({ ...m, at: m.now, now: Date.now() / 1000 }); }
  box.replaceChildren(`Son güncelleme ${when(seen).slice(Date.now() / 1000 - seen > 43200 ? 0 : 1).join(" ")}`);
  if (!box.isConnected) document.querySelector(".top").after(box);
  const again = () => { if (document.hidden) document.addEventListener("visibilitychange", again, { once: true }); else if (S.copy) { timer = null; copy(hosts); } };
  timer = setTimeout(again, gap); gap = Math.min(600000, 1.5 * gap);
}
