/* Sahte öğelerle çalışan sayfa: app.js tarayıcısız yüklenir */
export class El {
  kids = []; attrs = {}; style = {}; className = ""; textContent = "";
  get rows() { return this.kids; }
  append(...kids) { this.kids.push(...kids); }
  replaceChildren(...kids) { this.kids = kids; }
  setAttribute(k, v) { this.attrs[k] = v; }
  get isConnected() { return !!this.shown; }
  addEventListener() {} contains() { return false; } remove() { this.shown = false; } after(x) { this.next = x; x.shown = true; } querySelector() { return null; } querySelectorAll() { return []; }
}
/* dataset: sayfanın bildiği depo ve motor adresleri; more: ağ ve öteki tarayıcı nesneleri. → { node(seçici), page, fire(olay) } */
export function open(dataset, more) {
  const nodes = {}, heard = {}, node = q => nodes[q] ??= new El(), page = { hidden: false, documentElement: { dataset }, querySelector: node, createElement: () => new El(), createElementNS: () => new El(), addEventListener(k, f) { (heard[k] ??= []).push(f); }, removeEventListener(k, f) { heard[k] = heard[k]?.filter(g => g !== f); } };
  for (const [k, value] of Object.entries({ document: page, localStorage: {}, history: {}, location: { hash: "", href: "https://site.dev/" }, scrollY: 0, scrollTo() {}, addEventListener() {}, CSS: { escape: s => s }, EventSource: class {}, IntersectionObserver: class { observe() {} disconnect() {} }, ...more })) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  return { node, page, fire: k => heard[k]?.forEach(f => f()) };
}
export const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };
