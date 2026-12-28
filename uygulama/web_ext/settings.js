/* Uygulama ayarları: sitenin birebir renk (#efdfc7 / #351e13 / #9c2418) ve Poppins yazı tipi tasarımıyla. */
import { USER_LOC, h, onLoc, requestUserLocation } from "./app.js";

const NATIVE = () => globalThis.SismarNative ?? null;
const DEFAULTS = { notify: true, minMag: 3.0, maxKm: 0, sound: true, vibrate: true, fontScale: 100, canNotify: true, hasLoc: false };

function readPrefs() {
  try {
    const raw = NATIVE()?.getPrefs?.();
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
    const ls = localStorage.getItem("sismar_app_prefs");
    if (ls) return { ...DEFAULTS, ...JSON.parse(ls) };
  } catch {}
  return { ...DEFAULTS };
}
function writePrefs(p) {
  try { localStorage.setItem("sismar_app_prefs", JSON.stringify(p)); } catch {}
  try { NATIVE()?.savePrefs?.(JSON.stringify(p)); } catch {}
}

export function open(pane) {
  let state = readPrefs(), msg = "";

  const set = patch => {
    state = { ...state, ...patch };
    writePrefs(state);
    render();
  };

  const unsubLoc = onLoc(() => {
    if (pane.isConnected) {
      if (USER_LOC.lat != null) { state.hasLoc = true; msg = "Konum mesafe filtresi için kaydedildi."; }
      else if (USER_LOC.err) msg = USER_LOC.err;
      render();
    }
  });
  globalThis.__sismarPrefsChanged = () => { if (pane.isConnected) { state = readPrefs(); render(); } };

  function render() {
    const magStr = (Math.round(state.minMag * 10) / 10).toFixed(1);
    const presets = [2.5, 3.0, 3.5, 4.0, 4.5, 5.0];
    const dists = [[0, "Tüm depremler"], [100, "100 km"], [250, "250 km"], [500, "500 km"]];
    const fonts = [[92, "Küçük"], [100, "Normal"], [112, "Büyük"]];

    const sw = (checked, onChange) => h("input", { type: "checkbox", class: "switch", checked: checked ? "" : null, onchange: e => onChange(e.target.checked) });

    pane.replaceChildren(h("div", { class: "set-page" },
      h("h2", { tabindex: -1 }, "Ayarlar"),
      state.notify && !state.canNotify ? h("div", { class: "set-warn" }, "Android bildirim izni kapalı. Bildirim almak için aşağıdaki anahtarı açın veya telefon ayarlarından SİSMAR bildirimlerine izin verin.") : "",

      h("div", { class: "set-group" },
        h("div", { class: "set-title" }, "Deprem Bildirimleri"),
        h("div", { class: "set-row" },
          h("div", { class: "set-label" }, h("b", {}, "Bildirimler"), h("small", {}, "Kapalıyken arka planda hiçbir denetim çalışmaz (sıfır pil).")),
          sw(state.notify, v => { msg = ""; set({ notify: v }); }),
        ),
        h("div", { class: "set-row col" },
          h("div", { style: "display:flex;justify-content:space-between;align-items:baseline;gap:8px" },
            h("div", { class: "set-label" }, h("b", {}, "Minimum büyüklük"), h("small", {}, "Yalnız bu büyüklük ve üzerindeki depremler bildirilir.")),
            h("span", { class: "set-val" }, `M ${magStr}+`),
          ),
          h("input", {
            type: "range", class: "range", min: "1.5", max: "6.0", step: "0.1", value: magStr,
            oninput: e => { state.minMag = parseFloat(e.target.value); pane.querySelector(".set-val").textContent = `M ${state.minMag.toFixed(1)}+`; },
            onchange: e => set({ minMag: parseFloat(e.target.value) }),
          }),
          h("div", { class: "chips" }, presets.map(v => h("button", { type: "button", class: Math.abs(state.minMag - v) < 0.05 ? "on" : "", onclick: () => set({ minMag: v }) }, `M ${v.toFixed(1)}`))),
        ),
        h("div", { class: "set-row col" },
          h("div", { class: "set-label" }, h("b", {}, "Mesafe filtresi"), h("small", {}, state.maxKm > 0 ? (state.hasLoc || USER_LOC.lat != null ? `Kayıtlı konumunuza en çok ${state.maxKm} km uzaklıktaki depremler bildirilir.` : "Mesafe filtresi için konumunuzu bir kez kaydetmelisiniz.") : "Türkiye ve yakın çevresindeki tüm depremler bildirilir.")),
          h("div", { class: "chips" }, dists.map(([km, label]) => h("button", {
            type: "button", class: state.maxKm === km ? "on" : "",
            onclick: () => { set({ maxKm: km }); if (km > 0 && !state.hasLoc && USER_LOC.lat == null) requestUserLocation(); },
          }, label))),
        ),
        h("div", { class: "set-row" },
          h("div", { class: "set-label" }, h("b", {}, "Bildirim sesi"), h("small", {}, "Yeni deprem geldiğinde sistem bildirim sesi çalar.")),
          sw(state.sound, v => set({ sound: v })),
        ),
        h("div", { class: "set-row" },
          h("div", { class: "set-label" }, h("b", {}, "Titreşim"), h("small", {}, "Bildirimle birlikte kısa titreşim verir.")),
          sw(state.vibrate, v => set({ vibrate: v })),
        ),
        h("div", { class: "set-act" },
          h("button", { type: "button", class: "primary", onclick: () => { msg = "Test bildirimi gönderildi."; NATIVE()?.testNotify?.(); render(); } }, "Test bildirimi gönder"),
          state.maxKm > 0 ? h("button", { type: "button", onclick: () => { msg = "Konum güncelleniyor…"; requestUserLocation(); render(); } }, "Konumu güncelle") : "",
        ),
        msg ? h("p", { style: "padding:8px 0;font-size:.86rem;color:var(--blue);font-weight:600" }, msg) : "",
      ),

      h("div", { class: "set-group" },
        h("div", { class: "set-title" }, "Görünüm"),
        h("div", { class: "set-row col" },
          h("div", { class: "set-label" }, h("b", {}, "Yazı boyutu"), h("small", {}, "Tüm telefon ekranlarına uyumlu rahat okuma boyutu.")),
          h("div", { class: "chips" }, fonts.map(([pct, label]) => h("button", { type: "button", class: state.fontScale === pct ? "on" : "", onclick: () => set({ fontScale: pct }) }, label))),
        ),
      ),

      h("div", { class: "set-note" },
        h("b", {}, "SİSMAR v1.0 · Hafif Mimari"), h("br"),
        "Gereksiz arka plan servisi, reklam veya takip kodu içermez. Arayüz ve Poppins yazı tipleri cihaz içinden anında açılır; bildirimler açıkken yalnız pil dostu sistem zamanlayıcısı (ETag / 304) ile denetlenir.",
      ),
    ));
  }

  render();
  return {
    update: () => {},
    destroy: () => { unsubLoc(); globalThis.__sismarPrefsChanged = null; },
  };
}
