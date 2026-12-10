const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, JETZT, URL_T, cfg, fakeOdpFetch } = require("./fixtures/portal.cjs");
const c = ladeApp();
const plain = (x) => JSON.parse(JSON.stringify(x));

test("usLadeReihe: 48 h bei 10 min → limit 346, aufsteigend, nur gültige Punkte", async () => {
  const log = []; const c = ladeApp({ fetch: fakeOdpFetch(PORTALE.temperatur, log) });
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  const s = d.sensoren.find((x) => x.name.endsWith("0001"));
  const p = await c.usLadeReihe(d, s, 24, cfg(URL_T), { jetzt: JETZT });
  assert.match(log.at(-1), /limit=346/); assert.match(log.at(-1), /sort=%22timestamp%22\+desc/);
  assert.ok(p.length >= 280 && p.every((x, i) => i === 0 || x.t >= p[i - 1].t));
});
test("usChartDaten: Fenster 24 h, ohne null", () => {
  const punkte = [{ t: new Date("2026-12-09T09:00:00Z"), werte: { temperatur: 5 } },
    { t: new Date("2026-12-10T09:00:00Z"), werte: { temperatur: 7 } }, { t: new Date("2026-12-10T09:10:00Z"), werte: {} }];
  const ch = c.usChartDaten([{ sensor: { anzeigename: "Sensor 0001" }, punkte }], "temperatur", 24, JETZT);
  assert.deepEqual(plain(ch.datasets[0].data), [{ x: Date.parse("2026-12-10T09:00:00Z"), y: 7 }]);
  assert.equal(ch.datasets[0].borderColor, "#0d6efd");
});
test("Sensor-Tabelle leer: keine Punkte, kein Fehler", async () => {
  const c2 = ladeApp({ fetch: fakeOdpFetch(PORTALE.temperatur, [], { leer: ["swe-milesight-em300-0002"] }) });
  const d = await c2.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  const s = d.sensoren.find((x) => x.name.endsWith("0002"));
  assert.deepEqual(plain(await c2.usLadeReihe(d, s, 24, cfg(URL_T), { jetzt: JETZT })), []);
});
test("usDetailKopfHtml: auffällig-Text wörtlich", () => {
  const h = c.usDetailKopfHtml({ anzeigename: "Sensor 0037", werte: { temperatur: 21.1 }, zeit: new Date("2026-12-10T10:00:01Z"), still: false, auffaellig: true },
    { key: "temperatur", einheit: "°C", art: "temperatur" }, { median: 7.5 });
  assert.match(h, /Wert weicht stark von den übrigen Sensoren ab – möglicherweise in einem Gebäude oder in der Sonne\. Bitte prüfen\./);
});
test("usKlimakartenHtml: Feinstaub zeigt WHO 15 µg/m³", () => {
  const h = c.usKlimakartenHtml({ mittel24h: 20, who: 15, ueberWho: true, uba: { klasse: "mäßig", farbe: "#F0E641" } }, { key: "pm2_5", art: "feinstaub", einheit: "µg/m³" });
  assert.match(h, /15\s*µg\/m³/); assert.match(h, /mäßig/);
});
test("usZeitTicks: volle Stunden bzw. Tage in Ortszeit", () => {
  const ende = Date.parse("2026-12-10T10:35:00Z");
  const t24 = c.usZeitTicks(ende - 24 * 3600000, ende, 24).map((v) => c.usFormatUhrzeit(new Date(v)));
  assert.deepEqual([...t24], ["12:00", "18:00", "00:00", "06:00"]);
  const t7 = c.usZeitTicks(ende - 168 * 3600000, ende, 168).map((v) => c.usFormatUhrzeit(new Date(v)));
  assert.equal(t7.length, 7); assert.ok(t7.every((x) => x === "00:00"));
  assert.equal(c.usZeitTicks(ende - 720 * 3600000, ende, 720).length, 6);
});

test("usDetailAnzeige: Messzeit, Wert und still aus der Sensor-Tabelle", () => {
  const jetzt = new Date("2026-12-10T10:05:00Z");
  const sensor = { id: "a", zeit: new Date("2026-12-10T10:00:01Z"), werte: { temperatur: 7.8 }, still: false };
  const punkte = [
    { t: new Date("2026-12-10T09:49:00Z"), werte: { temperatur: 7.7, feuchte: 90 } },
    { t: new Date("2026-12-10T09:59:00Z"), werte: { temperatur: 7.9, feuchte: 91 } },
  ];
  const a = c.usDetailAnzeige(sensor, punkte, "temperatur", 10, jetzt);
  assert.equal(a.zeit.toISOString(), "2026-12-10T09:59:00.000Z");
  assert.deepEqual(plain(a.werte), { temperatur: 7.9, feuchte: 91 });
  assert.equal(a.still, false);
  assert.equal(c.usDetailAnzeige({ ...sensor, zeit: null, still: true, werte: {} }, punkte, "temperatur", 10, jetzt).still, false);
  const alt = [{ t: new Date("2026-12-08T09:00:00Z"), werte: { temperatur: 5 } }];
  assert.equal(c.usDetailAnzeige(sensor, alt, "temperatur", 10, jetzt).still, true);
  const leer = c.usDetailAnzeige(sensor, [], "temperatur", 10, jetzt);
  assert.equal(leer.zeit.toISOString(), "2026-12-10T10:00:01.000Z");
  assert.equal(leer.werte.temperatur, 7.8);
});
