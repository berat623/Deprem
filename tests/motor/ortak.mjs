/* Testlerin ortak araçları: veri dosyaları, motoru canlıymış gibi oynatan benzetim, miniSEED üretici. */
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { Engine } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { records } from "../../deprem/web/motor/mseed.js";
import { Picker } from "../../deprem/web/motor/picker.js";
import { Places } from "../../deprem/web/motor/places.js";
import { buildTable } from "../../deprem/web/motor/ttimes.js";

const at = p => new URL(`../../${p}`, import.meta.url), unzip = p => JSON.parse(zlib.gunzipSync(fs.readFileSync(at(p))));
export const INV = unzip("deprem/data/stations.json.gz"), DELAYS = JSON.parse(fs.readFileSync(at("deprem/data/delays.json"))), TABLE = buildTable();
export const PLACES = new Places(unzip("deprem/data/places.json.gz")), PICKER = new Picker(Object.fromEntries(["instance", "geofon", "stead"].map(k => [k, new Uint8Array(fs.readFileSync(at(`deprem/data/${k}.onnx`)))])));
export const json = name => JSON.parse(fs.readFileSync(at(`tests/data/${name}.json`)));

/* Dosyadaki kayıtlar: { key, cha, t0, end, bytes } */
export function load(name) {
  const b = new Uint8Array(fs.readFileSync(at(`tests/data/${name}.mseed`)));
  let i = 0;
  return [...records(b)].map(r => { const bytes = b.slice(i, i += r.size); return { key: r.key, cha: r.cha, t0: r.t0, end: r.t0 + r.n / r.sps, bytes }; });
}
export const subset = list => { const k = new Set(list.map(r => r.key)); return Object.fromEntries(Object.entries(INV).filter(([key]) => k.has(key))); };
export const motor = (inv = INV, more = {}) => new Engine({ inv, delays: DELAYS, places: PLACES, picker: PICKER, table: TABLE, ...more });

export class Sim {
  constructor(inv, more = {}) {
    this.t = 0; this.log = []; this.steps = 0;
    this.eng = motor(inv, { clock: () => this.t, notify: (kind, data) => { if (kind === "waves") this.waves = data; else this.log.push([this.t, kind, JSON.parse(JSON.stringify(data))]); }, ...more });
  }
  /* feed: [[varış anı, kayıt]]. Her saniye sıradaki iş biter (en çok `room` dilim) */
  play(feed, until, room = 60) {
    feed = [...feed].sort((a, b) => a[0] - b[0]);
    this.t = feed[0][0];
    for (let i = 0; this.t < until; this.t++) {
      while (i < feed.length && feed[i][0] <= this.t) this.eng.add(feed[i++][1].bytes);
      this.run(room);
    }
    return this.log.filter(l => l[1] === "event").map(l => l[2]);
  }
  run(room = 60) { for (let k = 0; this.eng.step() && k < room; k++) this.steps++; }
}
export const live = (r, delay = 4) => [r.end + delay, r];

/* Tek kanalın 32 bit tamsayı miniSEED 2 kayıtları (test verisi) */
export function record(net, sta, loc, cha, t0, sps, data) {
  const out = [];
  for (let i = 0; i < data.length; i += 900) {
    const part = data.slice(i, i + 900), b = new Uint8Array(4096), v = new DataView(b.buffer), d = new Date(Math.floor(t0 + i / sps + 1e-6) * 1000), put = (s, at, n) => [...s.padEnd(n)].forEach((c, k) => { b[at + k] = c.charCodeAt(0); });
    put("000001D ", 0, 8); put(sta, 8, 5); put(loc, 13, 2); put(cha, 15, 3); put(net, 18, 2);
    v.setUint16(20, d.getUTCFullYear()); v.setUint16(22, (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1);
    b[24] = d.getUTCHours(); b[25] = d.getUTCMinutes(); b[26] = d.getUTCSeconds(); v.setUint16(28, Math.round((t0 + i / sps + 1e-6 - Math.floor(t0 + i / sps + 1e-6)) * 1e4));
    v.setUint16(30, part.length); v.setInt16(32, sps); v.setInt16(34, 1); b[39] = 1; v.setUint16(44, 64); v.setUint16(46, 48);
    v.setUint16(48, 1000); b[52] = 3; b[53] = 1; b[54] = 12;
    part.forEach((x, k) => v.setInt32(64 + 4 * k, x));
    out.push(b);
  }
  return Uint8Array.from(out.flatMap(b => [...b]));
}

export const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≉ ${b} (±${tol})`), vertical = r => r.cha.endsWith("Z"), km = (e, lat, lon) => dist(e.lat, e.lon, lat, lon);

/* Kaydedilmiş gürültülü ağın bütün pikleriyle dolu motor */
export function network(name) {
  const net = json(name), t0 = net.t0, log = [], eng = motor(INV, { clock: () => t0 + 400, notify: (...x) => log.push(x) });
  eng.alive = (key, t) => (net.working[key] ?? []).some(([a, b]) => a <= t - t0 && t - t0 <= b);
  const picks = net.picks.filter(([key]) => key in INV).map(([key, ph, t, prob, snr]) => { const p = eng.pickAt(key, ph, t0 + t, prob, snr); eng.picksOf(key).push(p); return p; });
  return { eng, t0, log, picks };
}
