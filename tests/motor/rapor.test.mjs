/* Analiz raporu (bulut/src/rapor.js): hangi depreme hazırlanır, kapağı, bölümleri, haritaları; bölgenin her yerinde ve her büyüklükte sağlam çıktı */
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { region } from "../../bulut/src/bolge.js";
import { filename, report, reported } from "../../bulut/src/rapor.js";
import * as intensity from "../../deprem/web/motor/intensity.js";
import { axes, planes, plunge, style, tensor } from "../../deprem/web/motor/mechanism.js";
import { DATA, FILE, open } from "./belge.mjs";
import { PLACES } from "./ortak.mjs";

const T0 = 1798054838.88, NAME = "SİSMAR: Sismoloji ve Deprem Araştırma Merkezi", INK = "0.208 0.118 0.075 rg";
/* Motorun yayımladığı biçimde deprem */
function quake({ lat = 38.978, lon = 43.7275, depth = 6.7, mag = 3.2, kind = "mt", quality = "B", angles = [85, 58, -170], nsta = 29, ...more } = {}) {
  const m = tensor(...angles), [[xx, xy, xz], [, yy, yz], [, , zz]] = m, { p, b, t } = axes(m), ints = v => v.map(Math.round), n = 40, wave = k => Array.from({ length: n }, (_, i) => Math.round(90 * Math.sin(i / 3 + k)));
  const sol = { planes: [ints(angles), [175, 60, -20]], style: style(m), axes: { P: ints(plunge(p)), B: ints(plunge(b)), T: ints(plunge(t)) }, quality, spread: 12, kind, m: [xx, yy, zz, xy, xz, yz] };
  if (kind === "mt") Object.assign(sol, { mw: mag + .1, depth: 8, dc: 81, vr: 63, gap: 120, curve: [[5, 40], [8, 63], [12, 55], [18, 40]], fits: ["KO.VAN", "KO.AGRB", "KO.CLDR"].map((key, i) => ({ key, d: 60 + i, az: 100, vr: 60, lag: [0, 1], data: [0, 1, 2].map(wave), syn: [3, 4, 5].map(wave) })) });
  else Object.assign(sol, { n: 14, misfit: .11 });
  const top = intensity.predict(mag, Math.max(depth, 2)), radii = Object.fromEntries([3, 4, 5, 6, 7, 8, 9].map(l => [l, Math.round(intensity.radius(mag, depth, l - .5))]).filter(([, r]) => r >= 1));
  const stations = Array.from({ length: nsta }, (_, i) => { const d = 20 + 9 * i, az = i * 47 % 360; return { key: `KO.S${i}`, d, az, p: T0 + d / 6, pres: .1, pprob: .9, ...(i % 2 ? { s: T0 + d / 3.5, sres: -.2, sprob: .8 } : {}), ...(i % 3 ? { ml: mag, pga: 1.5 / (i + 1), pgv: .02, mmi: 1.4 } : {}), lat: lat + d / 111 * Math.cos(az * Math.PI / 180), lon: lon + d / 88 * Math.sin(az * Math.PI / 180) }; });
  return { id: "20261223194035", t0: T0, lat, lon, depth, fixed: false, zerr: 2, smaj: 3.4, smin: 2, saz: 135, gap: 93, dmin: 24.7, rms: .49, nsta, npick: 40, mag, magtype: "ML", magerr: .2, nmag: 8, status: "kesin", born: T0 + 40, updated: T0 + 900,
    first: { delay: 41.3, lat, lon, mag, nsta: 5 }, history: [], stations, place: PLACES.describe(lat, lon), ml: { value: mag, err: .2, n: 8 },
    intensity: { max: top, roman: intensity.roman(top), radii, towns: PLACES.around(lat, lon, 300).map(t => ({ ...t, i: Math.round(10 * intensity.predict(mag, Math.hypot(t.d, depth))) / 10 })).filter(t => t.i >= 2.5).slice(0, 24) }, mech: [sol], ...more };
}
const print = (e, more = {}) => report(e, { data: DATA, places: PLACES, near: [], since: T0 - 5 * 86400, now: T0 + 1800, ...more }), read = async (e, more) => open(await print(e, more));
const flat = doc => doc.text.replace(/\s+/g, " ");

test("rapor M 3.0 ve üzerinde, fay düzlemi çözülmüşse hazırlanır", () => {
  assert.deepEqual([quake(), quake({ mag: 2.95 }), quake({ mag: 2.94 }), quake({ mag: 6 }), quake({ kind: "fm" }), quake({ quality: "D" }), quake({ mech: [] })].map(reported), [true, true, false, true, true, false, false]);
});
test("dosya adı örnekteki gibidir: tarih, saat, yer, büyüklük", () => {
  assert.equal(filename(quake()), "20261223_224038_KUCUKKOY-MURADIYE_VAN_3.2.pdf");
});

test("harita verisi açılırken kabartma resimleri kopyalanmaz: motorun belleği dardır", () => {
  const tiles = Object.values(DATA.relief.tiles);
  assert.ok(tiles.length > 50 && tiles.every(t => t.buffer === FILE.buffer && [t[0], t[1], t.at(-2), t.at(-1)].join() === "255,216,255,217"));
});

test("kapak: logo, altında yer ve büyüklük, altında tarih; hepsi ortalı; kurum adı logodaki gibi yazılır", async () => {
  const [cover] = (await read(quake())).pages, at = t => { const l = cover.lines.find(l => l.text.includes(t)); assert.ok(l, `${t}: ${cover.text}`); return l; };
  const logo = cover.ops.match(/([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm\n\/X1 Do/).slice(1).map(Number), side = logo[0] * 2000;
  assert.ok(side >= 250 && Math.abs(logo[2] + side / 2 - 595.28 / 2) < .6, `logo ${side}, ${logo[2]}`);
  const lines = [at("KÜÇÜKKÖY–MURADİYE"), at("ML 3.2"), at("23 Aralık 2026"), at(NAME)];
  assert.ok(lines[0].y > logo[3] + side && lines.every((l, i) => !i || l.y > lines[i - 1].y), "sıra");
  for (const l of cover.lines) assert.ok(Math.abs((l.x + l.end) / 2 - 595.28 / 2) < .6, `ortalı değil: ${l.text}`);
  assert.ok(cover.lines.some(l => l.text === "2026"), "logodaki yıl");
  assert.doesNotMatch(cover.text, /Boğaziçi|Kandilli|KRDAE/i);
});
test("bütün sayfalar sitenin zemin rengindedir, yazılar Poppins gömülü yazı tipiyledir, sayfalar numaralıdır", async () => {
  const doc = await read(quake()), paper = fs.readFileSync(new URL("../../deprem/web/index.html", import.meta.url), "utf8").match(/--paper: #(\w{6})/)[1], rgb = [0, 2, 4].map(i => parseInt(paper.slice(i, i + 2), 16));
  for (const [i, p] of doc.pages.entries()) {
    assert.deepEqual(p.ops.split("\n")[1].split(" ").slice(0, 3).map(v => Math.round(v * 255)), rgb);
    if (i) assert.ok(p.lines.some(l => l.text === `${i + 1} / ${doc.pages.length}`), `${i + 1}. sayfanın numarası`);
  }
  assert.ok(Object.values(doc.fonts).every(f => f.base.startsWith("SISMAR+Poppins"))); assert.ok(doc.pages.length >= 6 && doc.pages.length <= 16, `${doc.pages.length} sayfa`);
});
test("her haritanın arkasında logo filigranı vardır", async () => {
  const doc = await read(quake()), maps = doc.pages.flatMap(p => [...p.ops.matchAll(/^%harita$/gm)]).length, marks = doc.pages.slice(1).flatMap(p => [...p.ops.matchAll(/\/A(\d+) gs\n(\S+ \S+ \S+ rg)\n[^\n]+ cm\n\/X1 Do/g)]);
  assert.ok(maps >= 5, `${maps} harita`); assert.equal(marks.length, maps);
  for (const [, a, color] of marks) assert.ok(a >= 6 && a <= 25 && color === INK, `${a} ${color}`);
});
test("bölümler ve değerler: bilgiler, şiddet, tektonik, odak mekanizması; otomatik ibaresi, afete hazırlık ve kaynakça yoktur", async () => {
  const text = flat(await read(quake()));
  for (const s of ["DEPREM ANALİZ RAPORU", "1. Deprem Bilgileri", "2. Depremin Şiddet Dağılımı", "3. Bölgenin Tektoniği, Depremselliği ve Deprem Tehlikesi", "4. Odak Mekanizması Çözümü", "38.9780° K", "43.7275° D", "22:40:38", "6.7 km", "moment tensörü", "85", "Muradiye", "VAN"]) assert.ok(text.includes(s), s);
  assert.doesNotMatch(text, /\bKaynaklar\b/);
  assert.doesNotMatch(text, /otomatik analiz raporu|Afete Hazırlık|Çözüm niteliği|Çözümün niteliği|undefined|Styron ve Pagani|Zhu ve Beroza|Woollam|Allen ve diğ\.|Bilal ve Askan|Worden|McKenzie|Reilinger|Şengör|Duman ve Emre|Emre ve diğ\.|ComCat|NCEI\/WDS/i);
  assert.match(text, /Doğu Anadolu/); assert.match(text, /1976/);                // Çaldıran
  const fm = flat(await read(quake({ kind: "fm" })));
  assert.match(fm, /ilk hareket yön/); assert.doesNotMatch(fm, /moment tensörü ters çözümü/);
});
test("raporda sistemi ve yetkili kurumu anlatan uyarı yazısı yoktur", async () => {
  for (const kind of ["mt", "fm"]) assert.doesNotMatch(flat(await read(quake({ kind }))), /uzman denetim|otomatik olarak üretilmiş|yetkili resmî kurum|değerler değişebilir/);
});
test("bölge metni yere uyar, motorun bölgesinde metinsiz yer kalmaz", () => {
  const spots = { "Kafkasya": [[40.18, 44.51], [39.95, 44.55]], "Kuzeybatı İran": [[38.2, 44.77], [38.55, 44.95], [39.29, 44.5]], "Doğu Anadolu,": [[38.5, 43.38], [39.92, 44.04], [40.6, 43.1], [39.27, 41.57]], "Kıbrıs Yayı'nın etki": [[36.9, 30.7], [36.78, 30.8], [36.92, 31.1]], "Göller Bölgesi": [[37.76, 30.55], [37.72, 30.29], [38.76, 30.54]], "Doğu Anadolu Fay Zonu'nun etki": [[36.92, 34.91], [37.6, 36.9]], "Arap Levhası'nın kuzey": [[35.34, 40.14], [37.16, 38.79]], "Anadolu Levhacığı'nın iç kesim": [[38.81, 37.93], [39.36, 39.21], [39.92, 32.85]], "Ölü Deniz": [[33.51, 36.29]] };
  for (const [name, list] of Object.entries(spots)) for (const p of list) assert.ok(region(...p)?.slice(0, 190).includes(name), `${name} ${p}: ${region(...p)?.slice(0, 120)}`);
  for (let lat = 33.5; lat < 43.5; lat += .05) for (let lon = 23.5; lon < 46.5; lon += .05) assert.ok(region(lat, lon), `${lat}, ${lon}`);
  assert.match(region(38.5, 43.38), /1903 Malazgirt.+1966 Varto/); assert.match(region(38.1, 46.3), /1997 Erdebil/);
});
test("67 km derinlikteki deprem sığ sayılmaz, kabuk faylanması gibi anlatılmaz", async () => {
  const text = flat(await read(quake({ lat: 36.8, lon: 28.2, depth: 67.9, angles: [90, 45, 90] })));
  assert.match(text, /orta derinlikte odaklı/); assert.doesNotMatch(text, /sığ odaklı depremler sınıfı|yer kabuğunun sıkıştığı/); assert.match(text, /dalan levha olduğunu/);
});
test("Mw, genlikten hesaplanmış gibi anlatılmaz", async () => {
  const text = flat(await read(quake({ mag: 5, magtype: "Mw", magerr: .1, nmag: 25 })));
  assert.match(text, /Büyüklük \(Mw\), 25 istasyonun uzun periyotlu kayıtlarının ters çözümünden/); assert.doesNotMatch(text, /ölçülen genliklerden hesaplanmıştır/);
});
test("açıların belirsizliği, motorun hesapladığından küçük yazılmaz", async () => {
  const say = async (quality, spread) => { const e = quake({ kind: "fm", quality }); e.mech[0].spread = spread; return flat(await read(e)).match(/açıların belirsizliği (.+?) olarak/)[1]; };
  assert.deepEqual([await say("A", 24), await say("A", 8), await say("B", 34), await say("C", 44), await say("C", 10)], ["yaklaşık 25°", "yaklaşık 15°", "yaklaşık 35°", "45° ve üzerinde", "30° ve üzerinde"]);
});
test("şiddet bağıntılarının geçerli olduğu aralık yazılır, kaynakça atfı yoktur", async () => {
  const text = flat(await read(quake())); assert.match(text, /5\.0–7\.9 olan sığ kabuk depremleri/); assert.match(text, /Derinlik belirsizliği \(%68\)/);
});
test("haritada açıklama kutusu büyük depremi örtmez, depreme adını veren ilçe yazılır", async () => {
  const doc = await read(quake()), map = doc.pages[1].lines.map(l => l.text); assert.ok(map.some(t => t === "Muradiye"), map.join("|"));
});
test("merkez üssü bir yerleşimin içindeyse sıfır uzaklık ve yön yazılmaz", async () => {
  assert.match(flat(await read(quake({ lat: 38.75, lon: 43.35 }))), /Merkez üssü, \S+ yerleşimine 1 kilometreden yakındır\./); assert.match(flat(await read(quake())), /Merkez üssü, Küçükköy yerleşiminin \d+\.\d km \S+(dadır|dedir)\./);
});
test("düşeye yakın eksene yatay bir doğrultu verilmez", async () => {
  const say = async angles => flat(await read(quake({ angles }))).match(/Basınç \(P\) ekseni [^.]+\./)[0];
  assert.deepEqual([await say([98, 42, 88]), await say([90, 45, -90]), await say([45, 90, 0])], ["Basınç (P) ekseni kuzey–güney doğrultusunda, gerilme (T) ekseni düşeye yakındır.", "Basınç (P) ekseni düşeye yakın, gerilme (T) ekseni kuzey–güney doğrultusundadır.", "Basınç (P) ekseni kuzey–güney, gerilme (T) ekseni doğu–batı doğrultusundadır."]);
});
test("yerleşimlerde beklenen şiddet yakından uzağa sıralanır", async () => {
  const e = quake({ mag: 5.2 }); e.intensity.towns.sort((a, b) => Math.round(b.i) - Math.round(a.i) || b.pop - a.pop);                            // motorun sırası
  const [, rows] = flat(await read(e)).match(/Yerleşim Uzaklık \(km\) Şiddet Tanım (.+?) İstasyon kayıtlarından/), far = [...rows.matchAll(/ (\d+\.\d) (?:X|IX|IV|V?I{0,3}) /g)].map(m => +m[1]);
  assert.ok(far.length >= 10, rows); assert.deepEqual(far, [...far].sort((a, b) => a - b));
});
test("artçılar: çevredeki kayıtlı depremler sayılır, yoksa söylenir", async () => {
  const near = [[-3600, 1.2], [600, 1.4], [700, 2.3], [900, .8]].map(([dt, mag], i) => ({ id: `a${i}`, t0: T0 + dt, lat: 38.98, lon: 43.75, depth: 7, mag }));
  assert.match(flat(await read(quake(), { near })), /depremden sonra .{0,60} 3 deprem/); assert.match(flat(await read(quake())), /başka deprem kaydedilmemiştir/);
  assert.match(flat(await read(quake(), { near: near.slice(1, 2) })), /bu depremden sonra 1 deprem bulunmaktadır; daha önce kaydedilmiş deprem yoktur\. Sonraki deprem .{0,40} ML 1\.4 büyüklüğündedir/);
  assert.match(flat(await read(quake(), { near: near.slice(0, 1) })), /bu depremden önce 1 deprem bulunmaktadır; sonrasında kaydedilmiş deprem yoktur/);
});
test("bölgenin her yerinde, her büyüklük ve derinlikte: boş ya da bozuk değer yazılmaz, yazılar sayfadan taşmaz", async () => {
  const spots = { Marmara: [40.8, 28.2], Rodos: [36.4, 28.1], Girit: [35.2, 25.1], Kıbrıs: [34.8, 32.6], Hatay: [36.2, 36.1], Tiflis: [41.7, 44.8], Bakü: [40.3, 49.9], Tebriz: [38.1, 46.3], Beyrut: [33.9, 35.5], Atina: [38, 23.7], Vrancea: [45.7, 26.6], Karadeniz: [42.8, 34], Libya: [32.6, 22.5], Erbil: [36.2, 44], Üsküp: [42, 21.4], Hazar: [39.5, 51.5] };
  let i = 0;
  for (const [name, [lat, lon]] of Object.entries(spots)) {
    const mag = [3, 4.4, 5.7, 7.8][i % 4], kind = i % 3 ? "mt" : "fm", depth = [5, 12, 61, 130][(i >> 2) % 4], e = quake({ lat, lon, mag, kind, depth, angles: [i * 23 % 360, 20 + i * 7 % 70, i * 47 % 360 - 180], ...(i % 5 ? {} : { intensity: { max: 1, roman: "I", radii: {}, towns: [] }, fixed: true, ml: undefined }) });
    const doc = await read(e, { near: Array.from({ length: i * 9 }, (_, k) => ({ id: `n${k}`, t0: T0 + (k - 3) * 700, lat: lat + k % 7 / 40, lon: lon + k % 5 / 40, depth: 9, mag: .6 + k % 30 / 10 })) });
    assert.doesNotMatch(doc.text, /undefined|NaN|null|Infinity|\[object|�/, name); assert.doesNotMatch(doc.pages.map(p => p.ops).join("\n"), /undefined|NaN|Infinity/, name);
    for (const [n, p] of doc.pages.entries()) for (const r of p.runs) assert.ok(r.x >= 30 && r.end <= 566 && r.y > 20 && r.y < 825, `${name} ${n + 1}: ${r.text} ${r.x}–${r.end}, ${r.y}`);
    i++;
  }
});
test("rapor hafiftir ve çabuk hazırlanır", async () => {
  const from = performance.now(), size = (await print(quake({ mag: 5.4, nsta: 120 }))).length, took = performance.now() - from;
  assert.ok(size < 1.5e6, `${size} B`); assert.ok(took < 4000, `${took} ms`);
});
