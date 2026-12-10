const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const c = ladeApp();

const p = (iso, v) => ({ t: new Date(iso), werte: { temperatur: v } });
const TEMP = { key: "temperatur", art: "temperatur", einheit: "°C" };

test("usUbaKlasse: Grenzen PM2,5 und PM10", () => {
  const k = (key, v) => c.usUbaKlasse(key, v).klasse;
  assert.equal(k("pm2_5", 5.4), "sehr gut");
  assert.equal(k("pm2_5", 5.5), "gut");
  assert.equal(k("pm2_5", 30), "mäßig");
  assert.equal(k("pm2_5", 50.4), "schlecht");
  assert.equal(k("pm2_5", 51), "sehr schlecht");
  assert.equal(k("pm10", 9), "sehr gut");
  assert.equal(k("pm10", 54), "mäßig");
  assert.equal(k("pm10", 91), "sehr schlecht");
  assert.equal(c.usUbaKlasse("pm2_5", 3).farbe, "#50F0E6");
  assert.equal(c.usUbaKlasse("temperatur", 3), null);
  assert.equal(c.usWhoRichtwert("pm2_5"), 15);
  assert.equal(c.usWhoRichtwert("pm10"), 45);
  assert.equal(c.usWhoRichtwert("temperatur"), null);
});

test("usTemperaturFarbe: Stopps, Zwischenwerte und Rand", () => {
  assert.equal(c.usTemperaturFarbe(30), "#d73027");
  assert.equal(c.usTemperaturFarbe(-40), "#313695");
  assert.equal(c.usTemperaturFarbe(50), "#a50026");
  assert.match(c.usTemperaturFarbe(7.5), /^#[0-9a-f]{6}$/);
  assert.notEqual(c.usTemperaturFarbe(7.5), c.usTemperaturFarbe(0));
});

test("usNeutralFarbe: Enden und gleiche Grenzen", () => {
  assert.equal(c.usNeutralFarbe(1, 1, 3), "#deebf7");
  assert.equal(c.usNeutralFarbe(3, 1, 3), "#08519c");
  assert.equal(c.usNeutralFarbe(5, 5, 5), c.usNeutralFarbe(2, 1, 3));
});

test("usKlimatage: Nachtfenster 18–06 UTC", () => {
  const punkte = [p("2026-12-09T17:50:00Z", 1), p("2026-12-09T18:10:00Z", 4), p("2026-12-10T05:50:00Z", 2.5),
    p("2026-12-10T06:10:00Z", -1), p("2026-12-10T09:00:00Z", 8)];
  const k = c.usKlimatage(punkte, "temperatur", new Date("2026-12-10T09:47:00Z"));
  assert.deepEqual([k.nachtMin, k.heuteMax, k.frost, k.tropennacht], [2.5, 8, true, false]);
  const fruh = c.usKlimatage(punkte, "temperatur", new Date("2026-12-10T03:00:00Z"));
  assert.equal(fruh.nachtMin, null);
  assert.equal(fruh.tropennacht, false);
});

test("usKlimatage: Sommer-Schwellen und Tagesbeginn in Ortszeit", () => {
  const k = c.usKlimatage([p("2026-06-30T21:30:00Z", 40), p("2026-07-01T00:30:00Z", 21), p("2026-07-01T13:00:00Z", 31)],
    "temperatur", new Date("2026-07-01T15:00:00Z"));
  assert.deepEqual([k.sommertag, k.heisserTag, k.tropennacht, k.heuteMax], [true, true, true, 31]);
  const leer = c.usKlimatage([], "temperatur", new Date("2026-07-01T15:00:00Z"));
  assert.deepEqual([leer.heuteMax, leer.nachtMin, leer.sommertag, leer.frost], [null, null, false, false]);
});

test("usFeinstaubKennzahlen: WHO und UBA nur bei Stundenwerten", () => {
  const pk = Array.from({ length: 24 }, (_, i) => ({ t: new Date(Date.UTC(2026, 11, 10, 9 - i)), werte: { pm2_5: 20 } }));
  const k = c.usFeinstaubKennzahlen(pk, "pm2_5", 60, new Date("2026-12-10T09:30:00Z"));
  assert.deepEqual([k.mittel24h, k.who, k.ueberWho, k.uba.klasse], [20, 15, true, "mäßig"]);
  assert.equal(c.usFeinstaubKennzahlen(pk, "pm2_5", 1440, new Date("2026-12-10T09:30:00Z")).uba, null);
  const leer = c.usFeinstaubKennzahlen([], "pm2_5", 60, new Date("2026-12-10T09:30:00Z"));
  assert.deepEqual([leer.mittel24h, leer.ueberWho, leer.uba], [null, false, null]);
});

test("usOrtAusPaket / usHeuteSatz", () => {
  assert.equal(c.usOrtAusPaket({ organization: { title: "Stadt Ettlingen" } }), "Ettlingen");
  assert.equal(c.usOrtAusPaket({ organization: { title: "Gemeinde Musterdorf" } }), "Musterdorf");
  assert.equal(c.usOrtAusPaket({}), "");
  assert.equal(c.usHeuteSatz({ median: 7.5, max: 8.1 }, TEMP), "Der wärmste Sensor liegt 0,6 Grad über dem Stadtmittel.");
  assert.equal(c.usHeuteSatz({ median: 4, max: 4.4 }, { key: "pm2_5", art: "feinstaub", einheit: "µg/m³" }),
    "Der höchste Wert liegt 0,4 µg/m³ über dem Mittel.");
  assert.equal(c.usHeuteSatz({ median: null, max: null }, TEMP), "");
});

test("usFeinstaubKennzahlen: keine UBA-Klasse für einen stillen Sensor", () => {
  const alt = Array.from({ length: 24 }, (_, i) => ({ t: new Date(Date.UTC(2026, 11, 8, 9 - i)), werte: { pm2_5: 5 } }));
  assert.equal(c.usFeinstaubKennzahlen(alt, "pm2_5", 60, new Date("2026-12-10T09:30:00Z")).uba, null);
});
