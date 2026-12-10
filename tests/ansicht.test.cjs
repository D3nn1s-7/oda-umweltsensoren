const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, JETZT, URL_T, cfg, fakeOdpFetch } = require("./fixtures/portal.cjs");
const c = ladeApp();

const TEMP = { key: "temperatur", label: "Temperatur", einheit: "°C", art: "temperatur" };
test("usJetztHtml: Zahl, Spanne, Stand, aktiv", () => {
  const h = c.usJetztHtml({ median: 7.5, min: 6.8, max: 7.9, aktiv: 6, gesamt: 7 }, TEMP, "Ettlingen", new Date("2026-12-10T10:00:01Z"));
  assert.match(h, /Jetzt in Ettlingen/); assert.match(h, /7,5\s*°C/);
  assert.match(h, /Spanne 6,8–7,9\s*°C · Stand 11:00 · 6 von 7 Sensoren aktiv/);
});
test("usJetztHtml: ohne Werte", () => {
  const h = c.usJetztHtml({ median: null, min: null, max: null, aktiv: 0, gesamt: 3 }, TEMP, "", null);
  assert.match(h, /Keine aktuellen Messwerte/); assert.doesNotMatch(h, /NaN|undefined/);
});
test("usMarkerHtml: Zustände und Escape", () => {
  const basis = { id: "x", anzeigename: "<b>x</b>", werte: { temperatur: 7.8 }, still: false, auffaellig: false };
  assert.match(c.usMarkerHtml(basis, TEMP, "#fff"), />7,8</);
  assert.match(c.usMarkerHtml({ ...basis, still: true }, TEMP, "#fff"), /us-marker--still[\s\S]*–/);
  assert.match(c.usMarkerHtml({ ...basis, auffaellig: true }, TEMP, "#fff"), /us-marker--auffaellig/);
  assert.doesNotMatch(c.usMarkerHtml(basis, TEMP, "#fff"), /<b>x<\/b>/);
});
test("usRanglisteHtml: 5 Einträge mit Sensor-Kennung, IDs mit uid", () => {
  const hoch = [1,2,3,4,5].map((i) => ({ id: "s" + i, anzeigename: "Sensor 000" + i, werte: { temperatur: 7 + i / 10 } }));
  const h = c.usRanglisteHtml({ median: 7, hoch, tief: [] }, TEMP, "hoch", "u1");
  assert.equal((h.match(/data-us-sensor=/g) || []).length, 5);
  assert.doesNotMatch(h, /id="(?!us-u1-)/);
});
test("usPanelHtml: Temperatur-Fixture", async () => {
  const c2 = ladeApp({ fetch: fakeOdpFetch(PORTALE.temperatur, []) });
  const d = await c2.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  const h = c2.usPanelHtml(d, "temperatur", "u1");
  assert.match(h, /us-panel/); assert.match(h, /Jetzt in Ettlingen/); assert.match(h, /Temperatursensoren/);
  assert.match(h, /am wärmsten/); assert.match(h, /Sensor 0008/); assert.doesNotMatch(h, /us-chip/);
});

test("usInfoHtml: Methodik-Box und weiterführende Links aus der Instanz", () => {
  assert.equal(c.usInfoHtml({}), "");
  assert.equal(c.usInfoHtml({ datenquelleHinweis: " ", weiterfuehrendeLinks: "" }), "");
  const h = c.usInfoHtml({ datenquelleHinweis: "<p>Rohdaten &amp; Grenzen</p>", weiterfuehrendeLinks: '<ul><li><a href="https://www.dwd.de/">DWD</a></li></ul>' });
  assert.match(h, /<summary>Methodik und Grenzen<\/summary><div class="us-info-inhalt"><p>Rohdaten &amp; Grenzen<\/p>/);
  assert.match(h, /<summary>Weitere Informationen<\/summary><div class="us-info-inhalt"><ul><li><a href="https:\/\/www.dwd.de\/">DWD/);
  assert.doesNotMatch(c.usInfoHtml({ datenquelleHinweis: "<p>x</p>" }), /Weitere Informationen/);
});
