const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, JETZT, URL_T, cfg, fakeOdpFetch } = require("./fixtures/portal.cjs");
const plain = (x) => JSON.parse(JSON.stringify(x));

function mit(portal, opt) { const log = []; const c = ladeApp({ fetch: fakeOdpFetch(portal, log, opt) }); return { c, log }; }
test("Temperatur: 4 Abrufe, Karte, Stadtmittel 7,5", async () => {
  const { c, log } = mit(PORTALE.temperatur);
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  assert.equal(log.length, 4); assert.equal(d.abfragen, 4);
  assert.equal(d.modus, "karte"); assert.equal(d.startKey, "temperatur"); assert.equal(d.abstandMin, 10);
  assert.equal(d.sensoren.filter((s) => s.lat != null).length, 7);
  assert.deepEqual(plain(d.sensoren.filter((s) => s.lat == null).map((s) => s.anzeigename)), ["Sensor 0008"]);
  assert.equal(c.usStadtwerte(d.sensoren.filter((s) => s.lat != null), "temperatur").median, 7.5);
  assert.ok(log.some((u) => /limit=5000/.test(u)));
});
test("Standort-Tabelle mit 120 Zeilen: alle auf der Karte", async () => {
  const { c } = mit(PORTALE.mitStandorten(120));
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  assert.equal(d.sensoren.filter((s) => s.lat != null).length, 120);
});
test("Feinstaub: Liste, 8 Abrufe, Start PM2,5, Gase verborgen", async () => {
  const u = "https://opendata.readi.de/api/3/action/package_show?id=feinstaubsensoren-ettlingen";
  const { c, log } = mit(PORTALE.feinstaub);
  const d = await c.usLadeUebersicht(u, cfg(u), { jetzt: JETZT });
  assert.equal(log.length, 8); assert.equal(d.modus, "liste"); assert.equal(d.startKey, "pm2_5");
  assert.deepEqual(plain(d.messgroessen.slice(0, 4).map((m) => m.key)), ["pm2_5", "pm10", "temperatur", "feuchte"]);
  assert.ok(!d.messgroessen.some((m) => /gas|aqi/.test(m.spalte)));
  assert.deepEqual(plain(d.sensoren.filter((s) => s.still).map((s) => s.name).sort()), ["Rathaus Ettlingen", "Schillerstraße", "Stadtbahnhof Ettlingen"]);
  assert.equal(d.sensoren.find((s) => s.name === "Seehof").werte.pm2_5 > 0, true);
});
test("Wetter: Sondierungen zählen als Werte (7 Abrufe), Spessart still, 10B", async () => {
  const u = "https://opendata.readi.de/api/3/action/package_show?id=wetterstationen-ettlingen";
  const { c, log } = mit(PORTALE.wetter);
  const d = await c.usLadeUebersicht(u, cfg(u), { jetzt: JETZT });
  assert.equal(log.length, 7); assert.equal(d.modus, "liste");
  assert.deepEqual(plain(d.messgroessen.map((m) => m.key)), ["temperatur", "feuchte", "luftdruck", "wind", "niederschlag"]);
  assert.equal(d.startKey, "temperatur");
  assert.equal(c.usMisstNicht(d.sensoren.find((s) => s.name === "Wetterstation Schlauchturm"), "temperatur"), true);
  assert.equal(d.sensoren.find((s) => s.name === "Wetterstation Spessart").still, true);
});
test("Aktualisieren: 1 Abruf; Fehler lässt alten Stand", async () => {
  const { c, log } = mit(PORTALE.temperatur, { fehlerAb: 6 });
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  const d2 = await c.usAktualisiere(d, cfg(URL_T), { jetzt: JETZT });
  assert.equal(log.length, 5); assert.equal(d2.sensoren.length, d.sensoren.length);
  await assert.rejects(c.usAktualisiere(d2, cfg(URL_T), { jetzt: JETZT }), /502/);
});
test("Abbruch: AbortError, keine weiteren Abrufe", async () => {
  const { c, log } = mit(PORTALE.feinstaub);
  const ac = new AbortController(); ac.abort();
  const u = "https://opendata.readi.de/api/3/action/package_show?id=feinstaubsensoren-ettlingen";
  await assert.rejects(c.usLadeUebersicht(u, cfg(u), { signal: ac.signal, jetzt: JETZT }), (e) => e.name === "AbortError");
  assert.ok(log.length <= 1);
});
test("usMitLimit: höchstens 4 gleichzeitig, Reihenfolge erhalten", async () => {
  let laufend = 0, max = 0; const { c } = mit(PORTALE.temperatur);
  const r = await c.usMitLimit([1,2,3,4,5,6,7,8,9], 4, async (x) => { laufend++; max = Math.max(max, laufend); await new Promise((f) => setTimeout(f, 5)); laufend--; return x * 2; });
  assert.equal(max, 4); assert.deepEqual(plain(r.map((e) => e.wert)), [2,4,6,8,10,12,14,16,18]);
});
