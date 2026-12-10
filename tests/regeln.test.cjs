const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const c = ladeApp();
const plain = (x) => JSON.parse(JSON.stringify(x));

const J = new Date("2026-12-10T10:05:00Z");
const s = (name, wert, zeit) => ({ id: name, name, werte: wert == null ? {} : { temperatur: wert }, zeit: zeit && new Date(zeit), abstandMin: null, spalten: null });
const TEMP = { key: "temperatur", art: "temperatur" };

test("usLimitFuer", () => {
  assert.equal(c.usLimitFuer(24, 10), 173);
  assert.equal(c.usLimitFuer(48, 10), 346);
  assert.equal(c.usLimitFuer(24, 60), 29);
  assert.equal(c.usLimitFuer(720, 10), 5000);
});

test("usMessabstandMin", () => {
  const z = ["2026-12-10T09:58:47Z", "2026-12-10T09:48:47Z", "2026-12-10T09:38:47Z"].map((x) => new Date(x));
  assert.equal(c.usMessabstandMin(z), 10);
  assert.equal(c.usMessabstandMin([z[0]]), 10);
  assert.equal(c.usMessabstandMin([z[0], z[0]]), 10);
  const stunden = [0, 1, 2, 3].map((h) => new Date(Date.UTC(2026, 11, 10, 9 - h)));
  assert.equal(c.usMessabstandMin(stunden), 60);
});

test("usSchneideFenster", () => {
  const p = ["2026-12-09T10:00:00Z", "2026-12-09T10:05:01Z", "2026-12-10T10:00:00Z"].map((t) => ({ t: new Date(t) }));
  assert.equal(c.usSchneideFenster(p, 24, J).length, 2);
});

test("usIstStill", () => {
  assert.equal(c.usIstStill(new Date("2026-12-10T08:06:00Z"), 10, J), false);
  assert.equal(c.usIstStill(new Date("2026-12-10T08:04:00Z"), 10, J), true);
  assert.equal(c.usIstStill(new Date("2026-12-10T07:06:00Z"), 60, J), false);
  assert.equal(c.usIstStill(null, 10, J), true);
});

test("Ettlinger Beispiel: 0037 auffällig, 0003 still, Stadtmittel 7,5", () => {
  const ok = "2026-12-10T10:00:01Z";
  const liste = [s("0001", 7.8, ok), s("0002", 7.5, ok), s("0004", 6.8, ok), s("0005", 7.9, ok), s("0006", 7.4, ok),
    s("0037", 21.1, ok), s("0003", 19.4, "2026-11-04T12:20:01Z")];
  c.usMarkiere(liste, TEMP, 10, J);
  assert.deepEqual(liste.filter((x) => x.auffaellig).map((x) => x.id), ["0037"]);
  assert.deepEqual(liste.filter((x) => x.still).map((x) => x.id), ["0003"]);
  const w = c.usStadtwerte(liste, "temperatur");
  assert.deepEqual([w.median, w.min, w.max, w.aktiv, w.gesamt], [7.5, 6.8, 7.9, 6, 7]);
  assert.deepEqual(plain(w.hoch.map((x) => x.id)), ["0005", "0001", "0002", "0006", "0004"]);
  assert.deepEqual(plain(w.tief.map((x) => x.id)), ["0004", "0006", "0002", "0001", "0005"]);
});

test("auffällig nur bei Temperatur und ab 3 Werten", () => {
  const ok = "2026-12-10T10:00:01Z";
  const pm = [s("a", 5, ok), s("b", 6, ok), s("c", 60, ok)].map((x) => ({ ...x, werte: { pm2_5: x.werte.temperatur } }));
  c.usMarkiere(pm, { key: "pm2_5", art: "feinstaub" }, 60, J);
  assert.equal(pm.some((x) => x.auffaellig), false);
  const zwei = [s("a", 7, ok), s("b", 30, ok)];
  c.usMarkiere(zwei, TEMP, 10, J);
  assert.equal(zwei.some((x) => x.auffaellig), false);
  assert.equal(c.usAuffaellige([{ id: "a", wert: 1 }, { id: "b", wert: 2 }]).size, 0);
});

test("10B: Sensor ohne Messgröße zählt nicht mit", () => {
  const ok = "2026-12-10T10:00:01Z";
  const liste = [s("a", 7, ok), s("b", 8, ok), { ...s("turm", null, ok), spalten: { wind: "wnd_spd_avg" } }];
  liste[0].spalten = { temperatur: "temp_avg" };
  liste[1].spalten = { temperatur: "temp_avg" };
  assert.equal(c.usMisstNicht(liste[2], "temperatur"), true);
  assert.equal(c.usMisstNicht(liste[0], "temperatur"), false);
  assert.equal(c.usMisstNicht(s("x", 1, ok), "temperatur"), false);
  c.usMarkiere(liste, TEMP, 10, J);
  const w = c.usStadtwerte(liste, "temperatur");
  assert.deepEqual([w.aktiv, w.gesamt, w.median], [2, 2, 7.5]);
});

test("leer oder ohne Werte: keine NaN", () => {
  const liste = [s("a", null, "2026-12-10T10:00:01Z"), s("b", 7, null)];
  c.usMarkiere(liste, TEMP, 10, J);
  const w = c.usStadtwerte(liste, "temperatur");
  assert.deepEqual([w.median, w.min, w.max, w.hoch.length], [null, null, null, 0]);
  assert.equal(liste[1].still, true);
  assert.equal(c.usStadtwerte([], "temperatur").median, null);
});

test("usSensorName", () => {
  assert.equal(c.usSensorName("swe-milesight-em300-0017"), "Sensor 0017");
  assert.equal(c.usSensorName("Rathaus Ettlingen"), "Rathaus Ettlingen");
  assert.equal(c.usSensorName("Seehof"), "Seehof");
  assert.equal(c.usSensorName("Wetterstation Schöllbronn/Spessart"), "Wetterstation Schöllbronn/Spessart");
});

test("usEindeutigeNamen: gleiche Kurznamen behalten den Originalnamen", () => {
  const liste = ["feinstaub-ost-01", "feinstaub-west-01", "swe-milesight-em300-0017"].map((name) => ({ name, anzeigename: c.usSensorName(name) }));
  c.usEindeutigeNamen(liste);
  assert.deepEqual(liste.map((x) => x.anzeigename), ["feinstaub-ost-01", "feinstaub-west-01", "Sensor 0017"]);
});

test("usFokusSelektor: alle data-us-Attribute des fokussierten Elements", () => {
  assert.equal(c.usFokusSelektor({ attributes: [{ name: "class", value: "us-chip" }, { name: "data-us-key", value: "pm2_5" }] }), '[data-us-key="pm2_5"]');
  assert.equal(c.usFokusSelektor({ attributes: [{ name: "data-us-sensor", value: 'a"b' }, { name: "data-us-aktion", value: "laden" }] }),
    '[data-us-sensor="a\\"b"][data-us-aktion="laden"]');
  assert.equal(c.usFokusSelektor({ attributes: [{ name: "class", value: "x" }] }), null);
  assert.equal(c.usFokusSelektor(null), null);
});
